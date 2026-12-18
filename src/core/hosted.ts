import { ServiceError } from './service.js';
import { hmacSha256Hex, validatePublicUrl } from './crypto.js';
import type { FetchLike } from '../types.js';
import type { Plan } from './stripe-billing.js';
import type { D1Adapter } from '../db/d1.js';

export interface EdgeRateLimiter { limit(input: { key: string }): Promise<{ success: boolean }> }
export const HOSTED_PLAN_LIMITS = {
  free: { track: 24, alert: 2, event: 12 },
  pro: { track: 2500, alert: 100, event: 10_000 },
} as const;
export interface HostedPublicPolicy {
  planFor(accountId: string): Promise<Plan>;
  edge(ip: string | undefined, family: 'api' | 'signup' | 'pixel' | 'webhook'): Promise<boolean>;
  reserve(family: 'signup' | 'track' | 'alert' | 'event', accountOrResource?: string): Promise<boolean>;
  admitAlert(accountId: string, input: unknown): unknown;
  allowClick(accountId: string, destination: URL): boolean;
  deliver: FetchLike;
}

function decodeMap(raw?: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* Invalid operator configuration fails closed. */ }
  return {};
}

function normalizedHttps(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 1000) return null;
  const check = validatePublicUrl(raw, false);
  if (!check.ok) return null;
  const url = new URL(check.url);
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search
    ? url.href : null;
}

export function createHostedPublicPolicy(options: {
  storage: Pick<D1Adapter, 'reserveHostedQuota'>;
  limiter?: EdgeRateLimiter;
  burstLimiter?: EdgeRateLimiter;
  webhookBindings?: string;
  clickOrigins?: string;
  fetcher?: FetchLike;
  planFor?: (accountId: string) => Promise<Plan>;
}): HostedPublicPolicy {
  const targets = decodeMap(options.webhookBindings);
  const clickOrigins = decodeMap(options.clickOrigins);
  function approved(account: string, url: string) {
    const records = Object.hasOwn(targets, account) ? targets[account] : undefined;
    if (!Array.isArray(records)) return null;
    for (const item of records) {
      if (!item || typeof item !== 'object') continue;
      if (normalizedHttps(item.url) === url && typeof item.signingSecret === 'string' && item.signingSecret.length >= 32) {
        return item.signingSecret as string;
      }
    }
    return null;
  }
  const planFor = options.planFor ?? (async () => 'free' as const);
  return {
    planFor,
    async edge(ip, family) {
      const limiter = family === 'signup' ? options.limiter : (options.burstLimiter ?? options.limiter);
      if (!limiter) return false;
      try {
        return (await limiter.limit({ key: `${family}:${ip || 'unavailable'}` })).success;
      } catch { return false; }
    },
    async reserve(family, key) {
      const window = Math.floor(Date.now() / 86_400_000);
      // D1 counters are global, unlike Cloudflare's approximate per-edge limiter.
      if (family === 'signup') return options.storage.reserveHostedQuota('signup:global', window, 24);
      if (!key) return false;
      const plan = await planFor(key);
      const totals = plan === 'pro' ? { track: 10_000, alert: 400, event: 30_000 } : { track: 360, alert: 72, event: 2000 };
      if (!(await options.storage.reserveHostedQuota(`${family}:${key}`, window, HOSTED_PLAN_LIMITS[plan][family]))) return false;
      return options.storage.reserveHostedQuota(plan === 'pro' ? `${family}:global:pro` : `${family}:global`, window, totals[family]);
    },
    admitAlert(account, input) {
      if (!input || typeof input !== 'object') throw new ServiceError(400, 'invalid_destination', 'Approved webhook required');
      const body = input as Record<string, unknown>;
      const url = normalizedHttps(body.destination);
      if (body.channel !== 'webhook' || !url || !approved(account, url) || body.secret !== undefined) {
        throw new ServiceError(403, 'destination_not_approved', 'Use an operator-approved signed webhook for this account');
      }
      // Signing configuration remains in the Worker secret, never in D1.
      return { channel: 'webhook', destination: url, events: Array.isArray(body.events) ? body.events.slice(0, 8) : body.events, human_only: true };
    },
    allowClick(account, destination) {
      const values = Object.hasOwn(clickOrigins, account) ? clickOrigins[account] : undefined;
      return destination.protocol === 'https:' && !destination.username && !destination.password && Array.isArray(values) && values.includes(destination.origin);
    },
    async deliver(input, init) {
      const url = normalizedHttps(typeof input === 'string' ? input : undefined);
      if (!url || init?.method !== 'POST' || typeof init.body !== 'string') throw new Error('Callback delivery blocked');
      const payload = JSON.parse(init.body) as { account_id?: unknown };
      const secret = typeof payload.account_id === 'string' ? approved(payload.account_id, url) : null;
      if (!secret) throw new Error('Callback delivery blocked');
      const headers = new Headers(init.headers);
      const timestamp = headers.get('X-Readbell-Timestamp');
      if (!timestamp) throw new Error('Callback delivery blocked');
      headers.set('X-Readbell-Signature', `sha256=${await hmacSha256Hex(secret, `${timestamp}.${init.body}`)}`);
      return (options.fetcher ?? fetch)(url, { method: 'POST', headers, body: init.body, redirect: 'error', signal: AbortSignal.timeout(3000) });
    },
  };
}
