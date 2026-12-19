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
    family: 'signup' | 'track' | 'alert' | 'event' | 'verify_email',
    accountOrResource?: string
  ): Promise<boolean>;
  admitAlert(accountId: string, input: unknown): Promise<AdmittedAlertResult>;
  allowClick(accountId: string, destination: URL, plan?: Plan): boolean;
  maxLinksFor(plan?: Plan): number;
  deliver: FetchLike;
}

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

function normalizedHttps(raw: unknown): string | null {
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
    url.search ||
    isIpLiteralHostname(url.hostname)
  ) {
    return null;
  }
  return url.href;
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
    for (const records of Object.values(targets)) {
      if (!Array.isArray(records)) continue;
      for (const item of records) {
        if (item && typeof item === 'object' && normalizedHttps((item as { url?: unknown }).url) === url) {
          return true;
        }
      }
    }
    return false;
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
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(dest) || dest.length > 254) {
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
        const url = normalizedHttps(dest);
        if (!url) {
          throw new ServiceError(
            400,
            'invalid_destination',
            'Webhook destination must be a valid HTTPS domain URL without query strings or IP literals'
          );
        }
        const parsedHost = new URL(url).hostname.toLowerCase();
        if (parsedHost === selfHost) {
          throw new ServiceError(
            403,
            'destination_not_approved',
            'Webhook destination cannot target readBell itself'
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

        // Self-serve custom webhook requires live challenge-response ownership proof
        const challenge = randomId('chk', 16);
        const verifyPayload = JSON.stringify({
          type: 'readbell.webhook.verify',
          challenge,
          account_id: account,
        });
        const verifyHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Readbell-Event': 'webhook.verify',
        };
        if (typeof body.secret === 'string' && body.secret.trim()) {
          const ts = String(Math.floor(Date.now() / 1000));
          verifyHeaders['X-Readbell-Timestamp'] = ts;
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
            const json = (await res.json().catch(() => null)) as { challenge?: unknown } | null;
            verifiedOk = json?.challenge === challenge;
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

      const url = normalizedHttps(parsed.href);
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
