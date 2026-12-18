import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { HOSTED_PLAN_LIMITS, type HostedPublicPolicy } from './core/hosted.js';
import type { StripeBilling } from './core/stripe-billing.js';
import {billingCompletePage, billingCompleteScript, billingCompleteStyles, billingPageHeaders} from './core/billing-page.js';
import type { StorageAdapter } from './db/adapter.js';
import type { AccountRecord, FetchLike } from './types.js';
import { sha256Hex } from './core/crypto.js';
import { renderLlmsTxt, renderSkillMd } from './core/docs.js';
import { PIXEL_HEADERS, TRANSPARENT_GIF_BYTES } from './core/pixel.js';
import {
  addAlertTarget,
  authenticateApiKey,
  getEmailStatus,
  markEmailReplied,
  registerAccount,
  serializeAlertTarget,
  serializeEmail,
  serializeEvent,
  ServiceError,
  wrapEmail,
} from './core/service.js';
import {
  processUnopenedTimeouts,
  recordClickAndEvaluateTriggers,
  recordOpenAndEvaluateTriggers,
} from './core/triggers.js';
import { createMcpHandlers } from './mcp/server.js';

export interface CreateAppOptions {
  storage: StorageAdapter;
  baseUrl?: string;
  allowLocalWebhooks?: boolean;
  cronSecret?: string;
  fetcher?: FetchLike;
  /** Production-hosted mode: invite-only signup; callback delivery unavailable. */
  hosted?: { registrationToken?: string; publicPolicy?: HostedPublicPolicy; billing?: StripeBilling };
}

function resolveBaseUrlFactory(configuredBaseUrl?: string) {
  return (c: Context): string => {
    if (configuredBaseUrl && configuredBaseUrl.trim().length > 0) {
      return configuredBaseUrl.trim().replace(/\/+$/, '');
    }
    const url = new URL(c.req.url);
    return `${url.protocol}//${url.host}`;
  };
}

function extractBearer(c: Context): string | null {
  const auth = c.req.header('authorization');
  if (!auth || !/^Bearer\s+/i.test(auth)) return null;
  return auth.replace(/^Bearer\s+/i, '').trim();
}

async function requireAccount(
  storage: StorageAdapter,
  c: Context
): Promise<AccountRecord> {
  const rawKey = extractBearer(c);
  const account = await authenticateApiKey(storage, rawKey);
  if (!account) {
    throw new ServiceError(401, 'unauthorized', 'Missing or invalid Bearer API key');
  }
  return account;
}

function headersToRecord(c: Context): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  c.req.raw.headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function extractClientIp(c: Context): string | null {
  const cfIp = c.req.header('cf-connecting-ip');
  if (cfIp) return cfIp;
  const xff = c.req.header('x-forwarded-for');
  if (xff) return xff.split(',')[0]?.trim() ?? null;
  return null;
}

async function runWithOptionalWaitUntil(
  c: Context,
  work: Promise<unknown>
): Promise<void> {
  try {
    const execCtx = c.executionCtx;
    if (execCtx && typeof execCtx.waitUntil === 'function') {
      execCtx.waitUntil(work.catch(() => undefined));
      return;
    }
  } catch {
    // Node / test runtime has no Cloudflare ExecutionContext
  }
  await work;
}

export const HOSTED_REGISTRATION_HEADER = 'X-Readbell-Registration-Token';

/** Defense in depth: hosted event handling cannot initiate callback requests. */
export const denyHostedEgress: FetchLike = async () => {
  throw new Error('Outbound alerts are disabled in the hosted preview');
};

export function createApp(options: CreateAppOptions) {
  const app = new Hono();
  const { storage } = options;
  const hosted = options.hosted;
  const allowLocalWebhooks = !hosted && (options.allowLocalWebhooks ?? false);
  const publicPolicy = hosted?.publicPolicy;
  const fetcher = hosted ? (publicPolicy?.deliver ?? denyHostedEgress) : (options.fetcher ?? fetch);
  const requireRegistration = async (c: Context) => {
    if (!hosted) return;
    if (publicPolicy) {
      if (!(await publicPolicy.edge(c.req.header('cf-connecting-ip'), 'signup')) || !(await publicPolicy.reserve('signup'))) {
        throw new ServiceError(429, 'signup_limited', 'Signup capacity is temporarily full');
      }
      return;
    }
    const expected = hosted.registrationToken?.trim() ?? '';
    if (expected.length < 32) {
      throw new ServiceError(403, 'registration_closed', 'Registration is closed on this instance');
    }
    const supplied = c.req.header(HOSTED_REGISTRATION_HEADER) ?? '';
    if (!supplied || supplied.length > 512) {
      throw new ServiceError(401, 'registration_unauthorized', 'A valid registration invitation is required');
    }
    const [a, b] = await Promise.all([sha256Hex(supplied), sha256Hex(expected)]);
    let mismatch = 0;
    for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
    if (mismatch !== 0) {
      throw new ServiceError(401, 'registration_unauthorized', 'A valid registration invitation is required');
    }
  };
  const resolveBaseUrl = resolveBaseUrlFactory(options.baseUrl);

  const reserve = async (kind: 'track' | 'alert', accountId: string) => {
    if (publicPolicy && !(await publicPolicy.reserve(kind, accountId))) {
      throw new ServiceError(429, 'usage_limited', 'This service has reached a usage limit; try again later');
    }
  };
  const track = async (c: Context, account: AccountRecord, input: unknown) => {
    await reserve('track', account.id);
    return wrapEmail(storage, account, resolveBaseUrl(c), input, publicPolicy ? {
      minimize: true,
      allowedClick: (destination) => publicPolicy.allowClick(account.id, destination),
    } : undefined);
  };
  const addAlert = async (account: AccountRecord, input: unknown) => {
    if (hosted && !publicPolicy) throw new ServiceError(403, 'alerts_disabled', 'Outbound alerts are disabled on this instance');
    const approved = publicPolicy ? publicPolicy.admitAlert(account.id, input) : input;
    await reserve('alert', account.id);
    return addAlertTarget(storage, account, approved, allowLocalWebhooks);
  };
  if (publicPolicy) {
    const limitBody = bodyLimit({ maxSize: 100_000, onError: (c) => c.json({error:'request_too_large'}, 413) });
    app.use('*', async (c, next) => {
      const path = c.req.path;
      if (path.startsWith('/p/') || path.startsWith('/c/')) return next();
      const family = path === '/v1/webhooks/stripe' ? 'webhook' : 'api';
      if (path !== '/health' && !(await publicPolicy.edge(c.req.header('cf-connecting-ip'), family))) {
        return c.json({error:'rate_limited'}, 429);
      }
      if (path.startsWith('/v1/') || path === '/mcp') c.header('Cache-Control', 'no-store');
      await next();
    });
    app.use('*', async (c, next) => {
      if (c.req.path === '/v1/webhooks/stripe') return next();
      return limitBody(c, next);
    });
  }

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Cron-Secret', 'Accept', HOSTED_REGISTRATION_HEADER],
    })
  );

  app.onError((err, c) => {
    if (err instanceof ServiceError) {
      return c.json({ error: err.code, message: err.message }, err.status as 400);
    }
    return c.json(
      {
        error: 'internal_error',
        message: hosted ? 'Unexpected server error' : err instanceof Error ? err.message : 'Unexpected server error',
      },
      500
    );
  });

  app.get('/health', (c) =>
    c.json({ ok: true, service: 'readBell', service_id: 'readbell', version: '0.1.0' })
  );

  app.get('/', (c) => {
    const baseUrl = resolveBaseUrl(c);
    return c.json({
      service: 'readBell',
      service_id: 'readbell',
      version: '0.1.0',
      description:
        'Email-agnostic open & click tracking with bot filtering, push alerts, and follow-up triggers for AI agents.',
      llms_txt: `${baseUrl}/llms.txt`,
      skill_md: `${baseUrl}/SKILL.md`,
      mcp: `${baseUrl}/mcp`,
      ...(hosted ? { registration: publicPolicy ? 'bounded_public' : 'invite_only', outbound_alerts: publicPolicy ? 'approved_webhooks_only' : false } : {}),
      project_site: 'https://muhib-karim.github.io/readbell',
      github: 'https://github.com/muhib-karim/readbell',
    });
  });

  app.get('/llms.txt', (c) =>
    c.text(renderLlmsTxt(resolveBaseUrl(c), publicPolicy ? 'public' : hosted ? 'preview' : undefined), 200, {
      'Content-Type': 'text/plain; charset=utf-8',
    })
  );

  app.get('/SKILL.md', (c) =>
    c.text(renderSkillMd(resolveBaseUrl(c), publicPolicy ? 'public' : hosted ? 'preview' : undefined), 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
    })
  );

  if (hosted) {
    const billing = hosted.billing;
    app.post('/v1/webhooks/stripe', async (c) => {
      if (!c.req.header('stripe-signature')) throw new ServiceError(400, 'invalid_stripe_signature', 'Stripe signature required.');
      if (!billing) throw new ServiceError(503, 'billing_not_configured', 'Billing is unavailable.');
      await billing.webhook(c.req.raw);
      return c.json({received:true});
    });
    app.post('/v1/billing/claim', async (c) => {
      const origin = c.req.header('origin');
      c.header('Cache-Control', 'no-store');
      c.header('Referrer-Policy', 'no-referrer');
      if (origin && origin !== new URL(c.req.url).origin) throw new ServiceError(403, 'claim_origin_rejected', 'Use readBell to activate checkout.');
      if (!billing) throw new ServiceError(503, 'billing_not_configured', 'Billing is unavailable.');
      return c.json(await billing.claim(c.req.raw));
    });
    app.get('/billing/complete', (c) => billing
      ? c.body(billingCompletePage, 200, {...billingPageHeaders, 'Content-Type':'text/html; charset=utf-8'})
      : c.text('Billing is not available yet.', 503, billingPageHeaders));
    app.get('/billing/complete.css', (c) => billing
      ? c.body(billingCompleteStyles, 200, {...billingPageHeaders, 'Content-Type':'text/css; charset=utf-8'})
      : c.text('Billing is not available yet.', 503, billingPageHeaders));
    app.get('/billing/complete.js', (c) => billing
      ? c.body(billingCompleteScript, 200, {...billingPageHeaders, 'Content-Type':'application/javascript; charset=utf-8'})
      : c.text('Billing is not available yet.', 503, billingPageHeaders));
  }
  if (publicPolicy) {
    app.get('/v1/account', async (c) => {
      const account = await requireAccount(storage, c);
      const plan = await publicPolicy.planFor(account.id);
      return c.json({account_id:account.id, plan, daily_limits:HOSTED_PLAN_LIMITS[plan]});
    });
  }

  app.post('/v1/register', async (c) => {
    await requireRegistration(c);
    let body: { label?: string } = {};
    try {
      const text = await c.req.text();
      if (text.trim().length > 0) {
        body = JSON.parse(text) as { label?: string };
      }
    } catch {
      throw new ServiceError(400, 'invalid_json', 'Request body must be valid JSON');
    }
    const created = await registerAccount(storage, resolveBaseUrl(c), body);
    return c.json(hosted ? { ...created, instructions: 'Store the new account key securely; use the same Authorization: Bearer header in REST and MCP.' } : created, 201);
  });

  app.post('/v1/track', async (c) => {
    const account = await requireAccount(storage, c);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ServiceError(400, 'invalid_json', 'Request body must be valid JSON');
    }
    const tracked = await track(c, account, body);
    return c.json(tracked, 201);
  });

  app.get('/v1/emails', async (c) => {
    const account = await requireAccount(storage, c);
    const limitParam = Number(c.req.query('limit') ?? '50');
    const limit = Number.isFinite(limitParam) ? limitParam : 50;
    const rows = await storage.listEmailsByAccount(account.id, limit);
    return c.json({
      count: rows.length,
      emails: rows.map(serializeEmail),
    });
  });

  app.get('/v1/emails/:id', async (c) => {
    const account = await requireAccount(storage, c);
    const status = await getEmailStatus(storage, account, c.req.param('id'));
    return c.json(status);
  });

  app.post('/v1/emails/:id/replied', async (c) => {
    const account = await requireAccount(storage, c);
    const res = await markEmailReplied(storage, account, c.req.param('id'));
    return c.json(res);
  });

  app.get('/v1/events', async (c) => {
    const account = await requireAccount(storage, c);
    const sinceParam = c.req.query('since');
    const since =
      sinceParam !== undefined && sinceParam !== '' && Number.isFinite(Number(sinceParam))
        ? Number(sinceParam)
        : undefined;
    const emailId = c.req.query('email_id')?.trim() || undefined;
    const humanOnlyRaw = c.req.query('human_only');
    const humanOnly =
      humanOnlyRaw === undefined ? true : humanOnlyRaw !== 'false' && humanOnlyRaw !== '0';
    const limitParam = Number(c.req.query('limit') ?? '50');
    const limit = Number.isFinite(limitParam) ? limitParam : 50;

    const events = await storage.listEvents({
      accountId: account.id,
      since,
      emailId,
      humanOnly,
      limit,
    });

    return c.json({
      human_only: humanOnly,
      count: events.length,
      events: events.map(serializeEvent),
    });
  });

  app.post('/v1/alerts', async (c) => {
    const account = await requireAccount(storage, c);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ServiceError(400, 'invalid_json', 'Request body must be valid JSON');
    }
    const created = await addAlert(account, body);
    return c.json(created, 201);
  });

  app.get('/v1/alerts', async (c) => {
    const account = await requireAccount(storage, c);
    const targets = await storage.listAlertTargets(account.id);
    return c.json({
      count: targets.length,
      targets: targets.map(serializeAlertTarget),
    });
  });

  app.delete('/v1/alerts/:id', async (c) => {
    const account = await requireAccount(storage, c);
    const deleted = await storage.deleteAlertTarget(c.req.param('id'), account.id);
    if (!deleted) {
      throw new ServiceError(404, 'not_found', 'Alert target not found');
    }
    return c.json({ deleted: true, target_id: c.req.param('id') });
  });

  app.post('/v1/cron/check-timeouts', async (c) => {
    const headerCronSecret =
      c.req.header('x-cron-secret') ?? extractBearer(c) ?? '';
    const hasValidCronSecret =
      Boolean(options.cronSecret) && headerCronSecret === options.cronSecret;

    let accountIdFilter: string | undefined;
    if (!hasValidCronSecret) {
      const account = await requireAccount(storage, c);
      accountIdFilter = account.id;
    }
    if (publicPolicy && !hasValidCronSecret) {
      throw new ServiceError(403, 'operator_only', 'Timeout sweeps are operator-managed');
    }

    let nowMs = Date.now();
    try {
      const text = await c.req.text();
      if (text.trim().length > 0) {
        const body = JSON.parse(text) as { now_ms?: unknown };
        if (typeof body.now_ms === 'number' && Number.isFinite(body.now_ms)) {
          nowMs = body.now_ms;
        }
      }
    } catch {
      throw new ServiceError(400, 'invalid_json', 'Request body must be valid JSON');
    }

    const result = await processUnopenedTimeouts(
      storage,
      nowMs,
      fetcher,
      accountIdFilter
    );
    return c.json(result);
  });

  app.get('/p/:pixelFile', async (c) => {
    const pixelFile = c.req.param('pixelFile');
    const emailId = pixelFile.endsWith('.gif')
      ? pixelFile.slice(0, -4)
      : pixelFile;

    if (publicPolicy) {
      const ip = c.req.header('cf-connecting-ip');
      const email = /^em_[0-9a-f]{20}$/.test(emailId) && await publicPolicy.edge(ip, 'pixel')
        ? await storage.getEmailById(emailId) : null;
      if (!email || !(await publicPolicy.reserve('event', email.account_id))) {
        return new Response(TRANSPARENT_GIF_BYTES, { status: 200, headers: PIXEL_HEADERS });
      }
    }
    const work = recordOpenAndEvaluateTriggers(
      storage,
      emailId,
      {
        userAgent: c.req.header('user-agent') ?? null,
        headers: headersToRecord(c),
        ip: extractClientIp(c),
      },
      fetcher
    );

    await runWithOptionalWaitUntil(c, work);

    return new Response(TRANSPARENT_GIF_BYTES, {
      status: 200,
      headers: PIXEL_HEADERS,
    });
  });

  app.get('/c/:linkId', async (c) => {
    const linkId = c.req.param('linkId');
    if (publicPolicy && (!/^lnk_[0-9a-f]{16}$/.test(linkId) || !(await publicPolicy.edge(c.req.header('cf-connecting-ip'), 'pixel')))) {
      return c.json({error:'not_found'}, 404);
    }
    const link = await storage.getLinkById(linkId);
    if (!link) {
      return c.json({ error: 'not_found', message: 'Tracked link not found' }, 404);
    }

    if (publicPolicy) {
      let destination: URL;
      try { destination = new URL(link.target_url); } catch { return c.json({error:'not_found'}, 404); }
      if (!publicPolicy.allowClick(link.account_id, destination)) return c.json({error:'not_found'}, 404);
      if (!(await publicPolicy.reserve('event', link.account_id))) return c.redirect(link.target_url, 302);
    }
    const work = recordClickAndEvaluateTriggers(
      storage,
      linkId,
      {
        userAgent: c.req.header('user-agent') ?? null,
        headers: headersToRecord(c),
        ip: extractClientIp(c),
      },
      fetcher
    );

    await runWithOptionalWaitUntil(c, work);

    return c.redirect(link.target_url, 302);
  });

  const mcp = createMcpHandlers({
    storage,
    resolveBaseUrl,
    hosted: Boolean(hosted),
    publicHosted: Boolean(publicPolicy),
    requireRegistration,
    track,
    addAlert,
  });

  app.get('/mcp', mcp.handleGet);
  app.post('/mcp', mcp.handlePost);

  return app;
}
