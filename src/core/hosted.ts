import { z } from 'zod';
import { ServiceError } from './service.js';
import { hmacSha256Hex, randomId, validatePublicUrl } from './crypto.js';
import type { FetchLike } from '../types.js';
import type { Plan } from './stripe-billing.js';
import type { D1Adapter } from '../db/d1.js';

export interface EdgeRateLimiter {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

export const HOSTED_PLAN_LIMITS = {
  free: { track: 50, alert: 5, event: 200 },
  pro: { track: 2500, alert: 25, event: 25_000 },
} as const;

export interface AdmittedAlertResult {
  input: Record<string, unknown>;
  verificationRequired: boolean;
  maxTargets: number;
}

export interface HostedPublicPolicy {
  planFor(accountId: string): Promise<Plan>;
  edge(
    ip: string | undefined,
    family: 'api' | 'signup' | 'pixel' | 'webhook'
  ): Promise<boolean>;
  reserve(
    family: 'signup' | 'track' | 'alert' | 'event' | 'verify_email' | 'verify_webhook',
    accountOrResource?: string
  ): Promise<boolean>;
  admitAlert(accountId: string, input: unknown): Promise<AdmittedAlertResult>;
  allowClick(accountId: string, destination: URL, plan?: Plan): boolean;
  allowClickRedirect(accountId: string, destination: URL): boolean;
  maxLinksFor(plan?: Plan): number;
  deliver: FetchLike;
}

const TELEGRAM_BOT_TOKEN_RE = /^\d+:[A-Za-z0-9_-]{8,}$/;
const TELEGRAM_CHAT_ID_RE = /^-?\d+$|^@[a-zA-Z0-9_]{5,}$/;
const MAX_VERIFY_RESPONSE_BYTES = 4096;

const NESTED_SHORTENERS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'is.gd',
  'ow.ly',
  'rb.gy',
  'cutt.ly',
  'rebrand.ly',
  'shorturl.at',
  'goo.gl',
]);

const DANGEROUS_EXTENSIONS_RE =
  /\.(?:exe|msi|scr|bat|cmd|apk|dmg|iso|ps1|vbs)(?:$|[?#])/i;

function decodeMap(raw?: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* Invalid operator configuration fails closed. */
  }
  return {};
}

function isIpLiteralHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) return true;
  if (host.includes(':')) return true;
  return false;
}

function normalizedHttps(
  raw: unknown,
  opts?: { allowSearch?: boolean }
): string | null {
  if (typeof raw !== 'string' || raw.length > 1000) return null;
  const check = validatePublicUrl(raw, false);
  if (!check.ok) return null;
  const url = new URL(check.url);
  if (
    url.protocol !== 'https:' ||
    url.port !== '' ||
    url.username ||
    url.password ||
    url.hash ||
    (!opts?.allowSearch && url.search) ||
    isIpLiteralHostname(url.hostname)
  ) {
    return null;
  }
  return url.href;
}

async function readResponseTextCapped(
  res: Response,
  maxBytes: number
): Promise<string | null> {
  if (!res.body) {
    const text = await res.text();
    return new TextEncoder().encode(text).byteLength > maxBytes ? null : text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function isPresetPushUrl(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (host === 'ntfy.sh' && /^\/[a-zA-Z0-9_-]{4,128}$/.test(url.pathname)) {
    return true;
  }
  if (
    (host === 'hooks.slack.com' || host === 'hooks.slack-gov.com') &&
    /^\/services\/[A-Za-z0-9/_-]+$/.test(url.pathname)
  ) {
    return true;
  }
  if (
    host === 'discord.com' &&
    /^\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname)
  ) {
    return true;
  }
  if (
    host === 'api.telegram.org' &&
    /^\/bot[^/]+\/sendMessage$/.test(url.pathname)
  ) {
    return true;
  }
  return false;
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

export function createHostedPublicPolicy(options: {
  storage: Pick<D1Adapter, 'reserveHostedQuota'>;
  limiter?: EdgeRateLimiter;
  burstLimiter?: EdgeRateLimiter;
  webhookBindings?: string;
  clickOrigins?: string;
  selfHostname?: string;
  fetcher?: FetchLike;
  planFor?: (accountId: string) => Promise<Plan>;
}): HostedPublicPolicy {
  const targets = decodeMap(options.webhookBindings);
  const clickOrigins = decodeMap(options.clickOrigins);
  const selfHost = options.selfHostname?.toLowerCase().trim() || 'readbell.muhibkarim.me';

  function approved(account: string, url: string) {
    const records = Object.hasOwn(targets, account) ? targets[account] : undefined;
    if (!Array.isArray(records)) return null;
    for (const item of records) {
      if (!item || typeof item !== 'object') continue;
      if (
        normalizedHttps(item.url) === url &&
        typeof item.signingSecret === 'string' &&
        item.signingSecret.length >= 32
      ) {
        return item.signingSecret as string;
      }
    }
    return null;
  }

  function isOperatorBoundUrl(url: string): boolean {
    let withoutSearch = url;
    try {
      const parsed = new URL(url);
      withoutSearch = `${parsed.origin}${parsed.pathname}`;
    } catch {
      /* Fall back to literal comparison. */
    }
    for (const records of Object.values(targets)) {
      if (!Array.isArray(records)) continue;
      for (const item of records) {
        if (!item || typeof item !== 'object') continue;
        const bound = normalizedHttps((item as { url?: unknown }).url);
        if (bound && (bound === url || bound === withoutSearch)) {
          return true;
        }
      }
    }
    return false;
  }

  function isBlockedWebhookHost(host: string): boolean {
    const normalized = host.toLowerCase();
    return (
      normalized === selfHost ||
      normalized === 'workers.dev' ||
      normalized.endsWith('.workers.dev')
    );
  }

  const planFor = options.planFor ?? (async () => 'free' as const);

  return {
    planFor,
    async edge(ip, family) {
      const limiter =
        family === 'signup' ? options.limiter : options.burstLimiter ?? options.limiter;
      if (!limiter) return false;
      try {
        return (await limiter.limit({ key: `${family}:${ip || 'unavailable'}` })).success;
      } catch {
        return false;
      }
    },
    async reserve(family, key) {
      const window = Math.floor(Date.now() / 86_400_000);
      if (family === 'signup') {
        return options.storage.reserveHostedQuota('signup:global', window, 48);
      }
      if (!key) return false;
      if (family === 'verify_email') {
        return options.storage.reserveHostedQuota(`verify_email:${key}`, window, 5);
      }
      if (family === 'verify_webhook') {
        const plan = await planFor(key);
        return options.storage.reserveHostedQuota(
          `verify_webhook:${key}`,
          window,
          plan === 'pro' ? 50 : 10
        );
      }
      const plan = await planFor(key);
      const totals =
        plan === 'pro'
          ? { track: 10_000, alert: 400, event: 30_000 }
          : { track: 600, alert: 120, event: 3000 };
      if (
        !(await options.storage.reserveHostedQuota(
          `${family}:${key}`,
          window,
          HOSTED_PLAN_LIMITS[plan][family]
        ))
      ) {
        return false;
      }
      return options.storage.reserveHostedQuota(
        plan === 'pro' ? `${family}:global:pro` : `${family}:global`,
        window,
        totals[family]
      );
    },
    async admitAlert(account, input) {
      if (!input || typeof input !== 'object') {
        throw new ServiceError(400, 'invalid_destination', 'Valid alert configuration required');
      }
      const body = input as Record<string, unknown>;
      const channel = typeof body.channel === 'string' ? body.channel : '';
      const dest = typeof body.destination === 'string' ? body.destination.trim() : '';
      const events = Array.isArray(body.events) ? body.events.slice(0, 8) : body.events;
      const cooldown =
        typeof body.cooldown_minutes === 'number' ? body.cooldown_minutes : undefined;
      const humanOnly = typeof body.human_only === 'boolean' ? body.human_only : true;
      const plan = await planFor(account);
      const maxTargets = HOSTED_PLAN_LIMITS[plan].alert;

      if (channel === 'email') {
        if (!z.email().safeParse(dest).success || dest.length > 254) {
          throw new ServiceError(400, 'invalid_destination', 'Valid email address is required');
        }
        return {
          input: {
            channel: 'email',
            destination: dest.toLowerCase(),
            events,
            human_only: humanOnly,
            ...(cooldown !== undefined ? { cooldown_minutes: cooldown } : {}),
          },
          verificationRequired: true,
          maxTargets,
        };
      }

      if (channel === 'ntfy') {
        let normalizedDest = dest;
        if (/^https?:\/\//i.test(dest)) {
          const parsed = normalizedHttps(dest);
          if (!parsed || !isPresetPushUrl(parsed)) {
            throw new ServiceError(
              403,
              'destination_not_approved',
              'Hosted ntfy targets accept a topic slug (4-128 chars) or https://ntfy.sh/<topic>'
            );
          }
          normalizedDest = parsed;
        } else if (!/^[a-zA-Z0-9_-]{4,128}$/.test(dest)) {
          throw new ServiceError(
            400,
            'invalid_destination',
            'Hosted ntfy topic must be 4-128 alphanumeric, underscore, or hyphen characters'
          );
        }
        return {
          input: {
            channel: 'ntfy',
            destination: normalizedDest,
            events,
            human_only: humanOnly,
            ...(cooldown !== undefined ? { cooldown_minutes: cooldown } : {}),
          },
          verificationRequired: false,
          maxTargets,
        };
      }

      if (channel === 'slack') {
        const parsed = normalizedHttps(dest);
        if (!parsed || !isPresetPushUrl(parsed) || !parsed.includes('slack')) {
          throw new ServiceError(
            403,
            'destination_not_approved',
            'Slack destination must be an https://hooks.slack.com/services/... URL'
          );
        }
        return {
          input: {
            channel: 'slack',
            destination: parsed,
            events,
            human_only: humanOnly,
            ...(cooldown !== undefined ? { cooldown_minutes: cooldown } : {}),
          },
          verificationRequired: false,
          maxTargets,
        };
      }

      if (channel === 'discord') {
        const normalizedDiscord = dest.replace(
          /^https:\/\/discordapp\.com\//i,
          'https://discord.com/'
        );
        const parsed = normalizedHttps(normalizedDiscord);
        if (!parsed || !isPresetPushUrl(parsed) || !parsed.startsWith('https://discord.com/')) {
          throw new ServiceError(
            403,
            'destination_not_approved',
            'Discord destination must be an https://discord.com/api/webhooks/<id>/<token> URL'
          );
        }
        return {
          input: {
            channel: 'discord',
            destination: parsed,
            events,
            human_only: humanOnly,
            ...(cooldown !== undefined ? { cooldown_minutes: cooldown } : {}),
          },
          verificationRequired: false,
          maxTargets,
        };
      }

      if (channel === 'telegram') {
        if (dest.startsWith('{')) {
          let parsed: { bot_token?: unknown; chat_id?: unknown };
          try {
            parsed = JSON.parse(dest) as { bot_token?: unknown; chat_id?: unknown };
          } catch {
            throw new ServiceError(
              400,
              'invalid_destination',
              'Invalid Telegram JSON destination'
            );
          }
          if (
            typeof parsed.bot_token !== 'string' ||
            typeof parsed.chat_id !== 'string' ||
            !TELEGRAM_BOT_TOKEN_RE.test(parsed.bot_token.trim()) ||
            !TELEGRAM_CHAT_ID_RE.test(parsed.chat_id.trim())
          ) {
            throw new ServiceError(
              400,
              'invalid_destination',
              'Telegram JSON destination requires a valid bot_token and chat_id'
            );
          }
        } else {
          const lastColon = dest.lastIndexOf(':');
          if (lastColon <= 0 || lastColon === dest.length - 1) {
            throw new ServiceError(
              400,
              'invalid_destination',
              'Telegram destination must be "<bot_token>:<chat_id>"'
            );
          }
          const botToken = dest.slice(0, lastColon).trim();
          const chatId = dest.slice(lastColon + 1).trim();
          if (
            !TELEGRAM_BOT_TOKEN_RE.test(botToken) ||
            !TELEGRAM_CHAT_ID_RE.test(chatId)
          ) {
            throw new ServiceError(
              400,
              'invalid_destination',
              'Telegram destination must contain a valid "<digits>:<token>:<chat_id>"'
            );
          }
        }
        return {
          input: {
            channel: 'telegram',
            destination: dest,
            events,
            human_only: humanOnly,
            ...(cooldown !== undefined ? { cooldown_minutes: cooldown } : {}),
          },
          verificationRequired: false,
          maxTargets,
        };
      }

      if (channel === 'webhook') {
        const url = normalizedHttps(dest, { allowSearch: true });
        if (!url) {
          throw new ServiceError(
            400,
            'invalid_destination',
            'Webhook destination must be a valid HTTPS domain URL without IP literals or credentials'
          );
        }
        const parsedHost = new URL(url).hostname.toLowerCase();
        if (isBlockedWebhookHost(parsedHost)) {
          throw new ServiceError(
            403,
            'destination_not_approved',
            'Webhook destination cannot target readBell or workers.dev hosts'
          );
        }

        if (approved(account, url)) {
          if (body.secret !== undefined) {
            throw new ServiceError(
              403,
              'destination_not_approved',
              'Use the operator-configured signing secret for this webhook binding'
            );
          }
          // Operator-approved binding keeps its secret in Worker env, never in D1.
          return {
            input: {
              channel: 'webhook',
              destination: url,
              events,
              human_only: true,
              ...(cooldown !== undefined ? { cooldown_minutes: cooldown } : {}),
            },
            verificationRequired: false,
            maxTargets,
          };
        }

        const verifyQuotaOk = await options.storage.reserveHostedQuota(
          `verify_webhook:${account}`,
          Math.floor(Date.now() / 86_400_000),
          plan === 'pro' ? 50 : 10
        );
        if (!verifyQuotaOk) {
          throw new ServiceError(
            429,
            'quota_exceeded',
            'Daily webhook verification quota reached'
          );
        }

        // Self-serve custom webhook requires live challenge-response ownership proof
        const challenge = randomId('chk', 16);
        const verifyPayload = JSON.stringify({
          type: 'readbell.webhook.verify',
          challenge,
          account_id: account,
        });
        const ts = String(Math.floor(Date.now() / 1000));
        const verifyHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Readbell-Event': 'webhook.verify',
          'X-Readbell-Timestamp': ts,
        };
        if (typeof body.secret === 'string' && body.secret.trim()) {
          verifyHeaders['X-Readbell-Signature'] = `sha256=${await hmacSha256Hex(body.secret.trim(), `${ts}.${verifyPayload}`)}`;
        }
        let verifiedOk = false;
        try {
          const res = await (options.fetcher ?? fetch)(url, {
            method: 'POST',
            redirect: 'error',
            signal: timeoutSignal(4000),
            headers: verifyHeaders,
            body: verifyPayload,
          });
          if (res.ok) {
            const rawText = await readResponseTextCapped(res, MAX_VERIFY_RESPONSE_BYTES);
            if (rawText !== null) {
              try {
                const json = JSON.parse(rawText) as { challenge?: unknown };
                verifiedOk = json?.challenge === challenge;
              } catch {
                verifiedOk = false;
              }
            }
          } else {
            await res.body?.cancel().catch(() => undefined);
          }
        } catch {
          verifiedOk = false;
        }
        if (!verifiedOk) {
          throw new ServiceError(
            403,
            'webhook_verification_failed',
            'Custom webhook failed live ownership verification (must return HTTP 200 JSON {"challenge":"<exact>"} to POST readbell.webhook.verify)'
          );
        }
        return {
          input: {
            channel: 'webhook',
            destination: url,
            ...(typeof body.secret === 'string' && body.secret.trim()
              ? { secret: body.secret.trim() }
              : {}),
            events,
            human_only: humanOnly,
            ...(cooldown !== undefined ? { cooldown_minutes: cooldown } : {}),
          },
          verificationRequired: false,
          maxTargets,
        };
      }

      throw new ServiceError(
        403,
        'destination_not_approved',
        'Unsupported alert channel'
      );
    },
    allowClick(account, destination, plan = 'free') {
      const explicit = Object.hasOwn(clickOrigins, account) ? clickOrigins[account] : undefined;
      if (Array.isArray(explicit)) {
        return (
          destination.protocol === 'https:' &&
          !destination.username &&
          !destination.password &&
          explicit.includes(destination.origin)
        );
      }
      if (
        destination.protocol !== 'https:' ||
        destination.username ||
        destination.password
      ) {
        return false;
      }
      const host = destination.hostname.toLowerCase();
      if (host === selfHost || isIpLiteralHostname(host)) return false;
      const check = validatePublicUrl(destination.href, false);
      if (!check.ok) return false;
      if (plan === 'free' && host.includes('xn--')) return false;
      if (NESTED_SHORTENERS.has(host)) return false;
      if (DANGEROUS_EXTENSIONS_RE.test(destination.pathname)) return false;
      return true;
    },
    allowClickRedirect(account, destination) {
      const explicit = Object.hasOwn(clickOrigins, account) ? clickOrigins[account] : undefined;
      if (Array.isArray(explicit)) {
        return (
          destination.protocol === 'https:' &&
          !destination.username &&
          !destination.password &&
          explicit.includes(destination.origin)
        );
      }
      if (
        destination.protocol !== 'https:' ||
        destination.username ||
        destination.password
      ) {
        return false;
      }
      const host = destination.hostname.toLowerCase();
      if (host === selfHost || isIpLiteralHostname(host)) return false;
      const check = validatePublicUrl(destination.href, false);
      if (!check.ok) return false;
      if (NESTED_SHORTENERS.has(host)) return false;
      if (DANGEROUS_EXTENSIONS_RE.test(destination.pathname)) return false;
      return true;
    },
    maxLinksFor(plan = 'free') {
      return plan === 'pro' ? 25 : 5;
    },
    async deliver(input, init) {
      const rawUrl = typeof input === 'string' ? input : undefined;
      if (!rawUrl || init?.method !== 'POST' || typeof init.body !== 'string') {
        throw new Error('Callback delivery blocked');
      }
      const check = validatePublicUrl(rawUrl, false);
      if (!check.ok) throw new Error('Callback delivery blocked');
      const parsed = new URL(check.url);
      if (
        parsed.protocol !== 'https:' ||
        parsed.port !== '' ||
        parsed.username ||
        parsed.password ||
        isIpLiteralHostname(parsed.hostname) ||
        parsed.hostname.toLowerCase() === selfHost
      ) {
        throw new Error('Callback delivery blocked');
      }

      if (isPresetPushUrl(parsed.href)) {
        return (options.fetcher ?? fetch)(parsed.href, {
          method: 'POST',
          headers: init.headers,
          body: init.body,
          redirect: 'error',
          signal: timeoutSignal(4000),
        });
      }

      if (isBlockedWebhookHost(parsed.hostname)) {
        throw new Error('Callback delivery blocked');
      }

      const url = normalizedHttps(parsed.href, { allowSearch: true });
      if (!url) throw new Error('Callback delivery blocked');

      let accountId: string | undefined;
      try {
        const bodyObj = JSON.parse(init.body) as { account_id?: unknown };
        if (typeof bodyObj.account_id === 'string') accountId = bodyObj.account_id;
      } catch {
        throw new Error('Callback delivery blocked');
      }

      const operatorSecret = accountId ? approved(accountId, url) : null;
      if (!operatorSecret && isOperatorBoundUrl(url)) {
        throw new Error('Callback delivery blocked');
      }
      const headers = new Headers(init.headers);
      if (operatorSecret) {
        const timestamp = headers.get('X-Readbell-Timestamp');
        if (!timestamp) throw new Error('Callback delivery blocked');
        headers.set(
          'X-Readbell-Signature',
          `sha256=${await hmacSha256Hex(operatorSecret, `${timestamp}.${init.body}`)}`
        );
      }

      return (options.fetcher ?? fetch)(url, {
        method: 'POST',
        headers,
        body: init.body,
        redirect: 'error',
        signal: timeoutSignal(4000),
      });
    },
  };
}
