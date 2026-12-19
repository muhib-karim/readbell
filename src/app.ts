import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { HOSTED_PLAN_LIMITS, type HostedPublicPolicy } from './core/hosted.js';
import type { StripeBilling } from './core/stripe-billing.js';
import {
  billingCompletePage,
  billingCompleteScript,
  billingCompleteStyles,
  billingPageHeaders,
} from './core/billing-page.js';
import {
  consolePageHeaders,
  consolePageHtml,
  consoleScript,
  consoleStyles,
} from './core/console-page.js';
import type { StorageAdapter } from './db/adapter.js';
import type { AccountRecord, AlertPayload, FetchLike } from './types.js';
import { randomId, sha256Hex, verifyActionToken } from './core/crypto.js';
import { renderLlmsTxt, renderSkillMd } from './core/docs.js';
import {
  renderVerificationEmail,
  type EmailTransport,
} from './core/email-transport.js';
import { dispatchAlert } from './core/alerts.js';
import {
  CLEAN_TRANSPARENT_PNG_BYTES,
  PIXEL_HEADERS,
  PNG_HEADERS,
  pngHeadersFor,
  SIGNATURE_BADGE_PNG_BYTES,
  TRANSPARENT_GIF_BYTES,
} from './core/pixel.js';
import {
  addAlertTarget,
  authenticateApiKey,
  getEmailStatus,
  markEmailReplied,
  muteEmail,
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
  actionSecret?: string;
  fetcher?: FetchLike;
  emailTransport?: EmailTransport;
  /** Production-hosted mode: invite-only signup; callback delivery controlled by policy. */
  hosted?: {
    registrationToken?: string;
    publicPolicy?: HostedPublicPolicy;
    billing?: StripeBilling;
  };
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

function renderActionConfirmationHtml(title: string, message: string, baseUrl: string): string {
  const esc = (s: string) =>
    s
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · readBell</title>
<body style="margin:0;padding:40px 20px;background:#FFFFFF;color:#111827;border-top:3px solid #C62828;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;line-height:1.6;">
<main style="max-width:540px;margin:0 auto;padding:28px;border:1px solid #E5E7EB;border-radius:14px;">
<h1 style="margin:0 0 12px;font-size:1.35rem;">${esc(title)}</h1>
<p style="margin:0 0 16px;color:#4B5563;">${esc(message)}</p>
<p style="margin:0;"><a href="${esc(baseUrl)}/app" style="color:#C62828;font-weight:600;">Open readBell Console</a></p>
</main>
</body>
</html>`;
}

export const HOSTED_REGISTRATION_HEADER = 'X-Readbell-Registration-Token';

/** Defense in depth: hosted preview cannot initiate callback requests. */
export const denyHostedEgress: FetchLike = async () => {
  throw new Error('Outbound alerts are disabled in the hosted preview');
};

export function createApp(options: CreateAppOptions) {
  const app = new Hono();
  const { storage } = options;
  const hosted = options.hosted;
  const allowLocalWebhooks = !hosted && (options.allowLocalWebhooks ?? false);
  const publicPolicy = hosted?.publicPolicy;
  const fetcher = hosted
    ? publicPolicy?.deliver ?? denyHostedEgress
    : options.fetcher ?? fetch;
  const emailTransport = options.emailTransport;
  const actionSecret = options.actionSecret?.trim() || randomId('act', 24);

  const requireRegistration = async (c: Context) => {
    if (!hosted) return;
    if (publicPolicy) {
      if (
        !(await publicPolicy.edge(c.req.header('cf-connecting-ip'), 'signup')) ||
        !(await publicPolicy.reserve('signup'))
      ) {
        throw new ServiceError(
          429,
          'signup_limited',
          'Signup capacity is temporarily full'
        );
      }
      return;
    }
    const expected = hosted.registrationToken?.trim() ?? '';
    if (expected.length < 32) {
      throw new ServiceError(
        403,
        'registration_closed',
        'Registration is closed on this instance'
      );
    }
    const supplied = c.req.header(HOSTED_REGISTRATION_HEADER) ?? '';
    if (!supplied || supplied.length > 512) {
      throw new ServiceError(
        401,
        'registration_unauthorized',
        'A valid registration invitation is required'
      );
    }
    const [a, b] = await Promise.all([sha256Hex(supplied), sha256Hex(expected)]);
    let mismatch = 0;
    for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
    if (mismatch !== 0) {
      throw new ServiceError(
        401,
        'registration_unauthorized',
        'A valid registration invitation is required'
      );
    }
  };
  const resolveBaseUrl = resolveBaseUrlFactory(options.baseUrl);

  const reserve = async (kind: 'track' | 'alert', accountId: string) => {
    if (publicPolicy && !(await publicPolicy.reserve(kind, accountId))) {
      throw new ServiceError(
        429,
        'usage_limited',
        'This service has reached a usage limit; try again later'
      );
    }
  };

  const track = async (c: Context, account: AccountRecord, input: unknown) => {
    await reserve('track', account.id);
    if (!publicPolicy) {
      return wrapEmail(storage, account, resolveBaseUrl(c), input);
    }
    const plan = await publicPolicy.planFor(account.id);
    return wrapEmail(storage, account, resolveBaseUrl(c), input, {
      minimize: false,
      maxLinks: publicPolicy.maxLinksFor(plan),
      allowedClick: (destination) =>
        publicPolicy.allowClick(account.id, destination, plan),
    });
  };

  const addAlert = async (c: Context, account: AccountRecord, input: unknown) => {
    if (hosted && !publicPolicy) {
      throw new ServiceError(
        403,
        'alerts_disabled',
        'Outbound alerts are disabled on this instance'
      );
    }
    const rawChannel =
      input && typeof input === 'object'
        ? (input as { channel?: unknown }).channel
        : undefined;
    if (rawChannel === 'email' && !emailTransport) {
      throw new ServiceError(
        503,
        'email_alerts_not_configured',
        'Email notifications require an outbound email transport; use ntfy, Slack, Discord, Telegram, a verified webhook, or the /app console.'
      );
    }

    let admittedInput: unknown = input;
    let verificationRequired = rawChannel === 'email';
    let maxTargets: number | undefined;

    if (publicPolicy) {
      const admitted = await publicPolicy.admitAlert(account.id, input);
      admittedInput = admitted.input;
      verificationRequired = admitted.verificationRequired;
      maxTargets = admitted.maxTargets;
      if (verificationRequired && !(await publicPolicy.reserve('verify_email', account.id))) {
        throw new ServiceError(
          429,
          'verification_limited',
          'Too many email verification requests today; try again later'
        );
      }
    }

    await reserve('alert', account.id);

    let pendingVerify: { token: string; destination: string } | null = null;
    const created = await addAlertTarget(
      storage,
      account,
      admittedInput,
      allowLocalWebhooks,
      {
        verificationRequired,
        maxTargets,
        onVerificationToken: (token, destination) => {
          pendingVerify = { token, destination };
        },
      }
    );

    if (pendingVerify !== null && emailTransport) {
      const { token, destination } = pendingVerify as {
        token: string;
        destination: string;
      };
      const base = resolveBaseUrl(c);
      const verifyUrl = `${base}/v1/alerts/verify?token=${encodeURIComponent(token)}`;
      const msg = renderVerificationEmail({ to: destination, verifyUrl });
      const sent = await emailTransport.send(msg);
      if (!sent.ok) {
        await storage.deleteAlertTarget(created.target_id, account.id);
        throw new ServiceError(
          503,
          'email_delivery_failed',
          sent.error ?? 'Failed to send verification email'
        );
      }
    }

    return created;
  };

  const testAlert = async (c: Context, account: AccountRecord, targetId: string) => {
    const target = await storage.getAlertTargetById(targetId, account.id);
    if (!target) {
      throw new ServiceError(404, 'not_found', 'Alert target not found');
    }
    if (!target.verified) {
      throw new ServiceError(
        409,
        'target_unverified',
        'Verify your email target by clicking the confirmation link before testing.'
      );
    }
    const now = Date.now();
    const testPayload: AlertPayload = {
      event: 'email.opened',
      event_id: randomId('evt'),
      email_id: randomId('em', 10),
      account_id: account.id,
      occurred_at: new Date(now).toISOString(),
      classification: 'human_likely',
      confidence: 'high',
      device: 'desktop',
      via: 'test',
      reason: 'Synthetic test notification requested from readBell',
      recipient_hint: 'test@example.com',
      subject: 'readBell Test Notification',
      provider_hint: null,
      human_open_count: 1,
      total_open_count: 1,
      click_count: 0,
      target_url: null,
    };
    const res = await dispatchAlert(target, testPayload, {
      fetcher,
      emailTransport,
      actionSecret,
      baseUrl: resolveBaseUrl(c),
      nowMs: now,
    });
    if (res.ok) {
      await storage
        .updateAlertTargetHealth(target.id, {
          consecutive_failures: 0,
          last_error: null,
          last_delivered_at: now,
        })
        .catch(() => undefined);
    }
    return {
      target_id: target.id,
      ok: res.ok,
      status: res.status ?? null,
      error: res.error ?? null,
    };
  };

  if (publicPolicy) {
    const limitBody = bodyLimit({
      maxSize: 100_000,
      onError: (c) => c.json({ error: 'request_too_large' }, 413),
    });
    app.use('*', async (c, next) => {
      const path = c.req.path;
      if (path.startsWith('/p/') || path.startsWith('/a/') || path.startsWith('/c/')) {
        return next();
      }
      const family = path === '/v1/webhooks/stripe' ? 'webhook' : 'api';
      if (
        path !== '/health' &&
        !(await publicPolicy.edge(c.req.header('cf-connecting-ip'), family))
      ) {
        return c.json({ error: 'rate_limited' }, 429);
      }
      if (path.startsWith('/v1/') || path === '/mcp') {
        c.header('Cache-Control', 'no-store');
      }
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
      allowHeaders: [
        'Content-Type',
        'Authorization',
        'X-Cron-Secret',
        'Accept',
        HOSTED_REGISTRATION_HEADER,
      ],
    })
  );

  app.onError((err, c) => {
    if (err instanceof ServiceError) {
      return c.json({ error: err.code, message: err.message }, err.status as 400);
    }
    return c.json(
      {
        error: 'internal_error',
        message: hosted
          ? 'Unexpected server error'
          : err instanceof Error
            ? err.message
            : 'Unexpected server error',
      },
      500
    );
  });

  app.get('/health', (c) =>
    c.json({ ok: true, service: 'readBell', service_id: 'readbell', version: '0.2.0' })
  );

  app.get('/', (c) => {
    const baseUrl = resolveBaseUrl(c);
    return c.json({
      service: 'readBell',
      service_id: 'readbell',
      version: '0.2.0',
      description:
        'Email-agnostic engagement tracking, bot/MPP filtering, multi-channel push & email alerts, and live console for AI agents.',
      llms_txt: `${baseUrl}/llms.txt`,
      skill_md: `${baseUrl}/SKILL.md`,
      mcp: `${baseUrl}/mcp`,
      console_url: `${baseUrl}/app`,
      ...(hosted
        ? {
            registration: publicPolicy ? 'bounded_public' : 'invite_only',
            outbound_alerts: publicPolicy ? 'self_serve_verified' : false,
          }
        : {}),
      project_site: 'https://muhib-karim.github.io/readbell',
      github: 'https://github.com/muhib-karim/readbell',
    });
  });

  app.get('/llms.txt', (c) =>
    c.text(
      renderLlmsTxt(resolveBaseUrl(c), publicPolicy ? 'public' : hosted ? 'preview' : undefined),
      200,
      { 'Content-Type': 'text/plain; charset=utf-8' }
    )
  );

  app.get('/SKILL.md', (c) =>
    c.text(
      renderSkillMd(resolveBaseUrl(c), publicPolicy ? 'public' : hosted ? 'preview' : undefined),
      200,
      { 'Content-Type': 'text/markdown; charset=utf-8' }
    )
  );

  // Built-in Live Console (/app) with strict CSP & no-transform
  app.get('/app', (c) =>
    c.body(consolePageHtml, 200, {
      ...consolePageHeaders,
      'Content-Type': 'text/html; charset=utf-8',
    })
  );
  app.get('/console.css', (c) =>
    c.body(consoleStyles, 200, {
      ...consolePageHeaders,
      'Content-Type': 'text/css; charset=utf-8',
    })
  );
  app.get('/console.js', (c) =>
    c.body(consoleScript, 200, {
      ...consolePageHeaders,
      'Content-Type': 'application/javascript; charset=utf-8',
    })
  );

  if (hosted) {
    const billing = hosted.billing;
    app.post('/v1/webhooks/stripe', async (c) => {
      if (!c.req.header('stripe-signature')) {
        throw new ServiceError(400, 'invalid_stripe_signature', 'Stripe signature required.');
      }
      if (!billing) throw new ServiceError(503, 'billing_not_configured', 'Billing is unavailable.');
      await billing.webhook(c.req.raw);
      return c.json({ received: true });
    });
    app.post('/v1/billing/claim', async (c) => {
      const origin = c.req.header('origin');
      c.header('Cache-Control', 'no-store');
      c.header('Referrer-Policy', 'no-referrer');
      if (origin && origin !== new URL(c.req.url).origin) {
        throw new ServiceError(403, 'claim_origin_rejected', 'Use readBell to activate checkout.');
      }
      if (!billing) throw new ServiceError(503, 'billing_not_configured', 'Billing is unavailable.');
      return c.json(await billing.claim(c.req.raw));
    });
    app.get('/billing/complete', (c) =>
      billing
        ? c.body(billingCompletePage, 200, {
            ...billingPageHeaders,
            'Content-Type': 'text/html; charset=utf-8',
          })
        : c.text('Billing is not available yet.', 503, billingPageHeaders)
    );
    app.get('/billing/complete.css', (c) =>
      billing
        ? c.body(billingCompleteStyles, 200, {
            ...billingPageHeaders,
            'Content-Type': 'text/css; charset=utf-8',
          })
        : c.text('Billing is not available yet.', 503, billingPageHeaders)
    );
    app.get('/billing/complete.js', (c) =>
      billing
        ? c.body(billingCompleteScript, 200, {
            ...billingPageHeaders,
            'Content-Type': 'application/javascript; charset=utf-8',
          })
        : c.text('Billing is not available yet.', 503, billingPageHeaders)
    );
  }

  // Always register /v1/account so /app Console works identically on hosted and self-hosted runtimes
  app.get('/v1/account', async (c) => {
    const account = await requireAccount(storage, c);
    if (publicPolicy) {
      const plan = await publicPolicy.planFor(account.id);
      return c.json({
        account_id: account.id,
        plan,
        daily_limits: HOSTED_PLAN_LIMITS[plan],
      });
    }
    return c.json({
      account_id: account.id,
      plan: 'self_hosted',
      daily_limits: null,
    });
  });

  app.get('/favicon.ico', (c) =>
    c.body(null, 204, { 'Cache-Control': 'public, max-age=86400' })
  );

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
    return c.json(
      hosted
        ? {
            ...created,
            instructions:
              'Store the new account key securely; use the same Authorization: Bearer header in REST and MCP. Open /app to configure notifications.',
          }
        : created,
      201
    );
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
      emails: rows.map((row) => serializeEmail(row)),
    });
  });

  // Signed one-click mute link from notification emails (must be registered before /:id)
  const handleSignedMute = async (c: Context) => {
    const token = c.req.query('token')?.trim() ?? '';
    const parsed = token
      ? await verifyActionToken<{ act?: string; email_id?: string; account_id?: string }>(
          actionSecret,
          token
        )
      : null;
    if (!parsed || parsed.act !== 'mute' || !parsed.email_id || !parsed.account_id) {
      return c.html(
        renderActionConfirmationHtml(
          'Invalid mute link',
          'This mute link is invalid or has expired.',
          resolveBaseUrl(c)
        ),
        400,
        { 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }
      );
    }
    const email = await storage.getEmailById(parsed.email_id);
    if (!email || email.account_id !== parsed.account_id) {
      return c.html(
        renderActionConfirmationHtml(
          'Email not found',
          'This tracked email could not be found.',
          resolveBaseUrl(c)
        ),
        404,
        { 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }
      );
    }
    await storage.updateEmailStats(email.id, { muted: 1 });
    if (c.req.method === 'POST') {
      return c.json({ email_id: email.id, muted: true });
    }
    return c.html(
      renderActionConfirmationHtml(
        'Email alerts muted',
        `Outbound alerts for "${email.subject || email.id}" have been muted. Events will still be logged in your console.`,
        resolveBaseUrl(c)
      ),
      200,
      { 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }
    );
  };
  app.get('/v1/emails/mute', handleSignedMute);
  app.post('/v1/emails/mute', handleSignedMute);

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

  app.post('/v1/emails/:id/mute', async (c) => {
    const account = await requireAccount(storage, c);
    return c.json(await muteEmail(storage, account, c.req.param('id'), true));
  });

  app.delete('/v1/emails/:id/mute', async (c) => {
    const account = await requireAccount(storage, c);
    return c.json(await muteEmail(storage, account, c.req.param('id'), false));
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

  app.get('/v1/stream', async (c) => {
    const account = await requireAccount(storage, c);
    const enc = new TextEncoder();
    const initialEvents = await storage.listEvents({
      accountId: account.id,
      humanOnly: false,
      limit: 20,
    });
    const snapshot = initialEvents.map(serializeEvent);
    let lastTs = snapshot[0]?.created_at_ms ?? Date.now();

    const stream = new ReadableStream({
      start(controller) {
        const pushFrame = (event: string, data: unknown) => {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        controller.enqueue(enc.encode('retry: 4000\n\n'));
        pushFrame('snapshot', { count: snapshot.length, events: snapshot });

        if (hosted) {
          controller.close();
          return;
        }

        const pollTimer = setInterval(async () => {
          try {
            const fresh = await storage.listEvents({
              accountId: account.id,
              since: lastTs + 1,
              humanOnly: false,
              limit: 20,
            });
            if (fresh.length > 0) {
              const serialized = fresh.map(serializeEvent);
              lastTs = Math.max(lastTs, ...serialized.map((e) => e.created_at_ms));
              pushFrame('activity', { count: serialized.length, events: serialized });
            } else {
              controller.enqueue(enc.encode(': keepalive\n\n'));
            }
          } catch {
            clearInterval(pollTimer);
            controller.close();
          }
        }, 2500);

        c.req.raw.signal.addEventListener('abort', () => {
          clearInterval(pollTimer);
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        });
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'private, no-store, no-transform',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.get('/v1/alerts/verify', async (c) => {
    const token = c.req.query('token')?.trim() ?? '';
    if (!token) {
      return c.html(
        renderActionConfirmationHtml(
          'Verification link invalid',
          'No verification token was supplied.',
          resolveBaseUrl(c)
        ),
        400,
        { 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }
      );
    }
    const tokenHash = await sha256Hex(token);
    const verified = await storage.verifyAlertTargetByTokenHash(tokenHash, Date.now());
    if (!verified) {
      return c.html(
        renderActionConfirmationHtml(
          'Verification expired or invalid',
          'This email verification link is invalid or has already expired. Remove and re-add the email alert in your console to request a new link.',
          resolveBaseUrl(c)
        ),
        400,
        { 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }
      );
    }
    return c.html(
      renderActionConfirmationHtml(
        'Email alerts verified',
        `Notifications to ${verified.destination} are now active.`,
        resolveBaseUrl(c)
      ),
      200,
      { 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }
    );
  });

  const handleUnsubscribe = async (c: Context) => {
    const token = c.req.query('token')?.trim() ?? '';
    const parsed = token
      ? await verifyActionToken<{ act?: string; target_id?: string; account_id?: string }>(
          actionSecret,
          token
        )
      : null;
    if (!parsed || parsed.act !== 'unsub' || !parsed.target_id) {
      if (c.req.method === 'POST') {
        return c.json({ error: 'invalid_unsubscribe_token' }, 400);
      }
      return c.html(
        renderActionConfirmationHtml(
          'Invalid unsubscribe link',
          'This unsubscribe link is invalid or has expired.',
          resolveBaseUrl(c)
        ),
        400,
        { 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }
      );
    }
    const disabled = await storage.disableAlertTargetById(parsed.target_id);
    if (!disabled) {
      if (c.req.method === 'POST') {
        return c.json({ error: 'not_found' }, 404);
      }
      return c.html(
        renderActionConfirmationHtml(
          'Target not found',
          'This alert target was already removed.',
          resolveBaseUrl(c)
        ),
        404,
        { 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }
      );
    }
    if (c.req.method === 'POST') {
      return c.json({ unsubscribed: true, target_id: parsed.target_id }, 200);
    }
    return c.html(
      renderActionConfirmationHtml(
        'Email alerts unsubscribed',
        'You will no longer receive readBell notification emails for this target.',
        resolveBaseUrl(c)
      ),
      200,
      { 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer' }
    );
  };
  app.get('/v1/alerts/unsubscribe', handleUnsubscribe);
  app.post('/v1/alerts/unsubscribe', handleUnsubscribe);

  app.post('/v1/alerts', async (c) => {
    const account = await requireAccount(storage, c);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ServiceError(400, 'invalid_json', 'Request body must be valid JSON');
    }
    const created = await addAlert(c, account, body);
    return c.json(created, 201);
  });

  app.post('/v1/alerts/:id/test', async (c) => {
    const account = await requireAccount(storage, c);
    const res = await testAlert(c, account, c.req.param('id'));
    return c.json(res, res.ok ? 200 : 502);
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
      throw new ServiceError(
        403,
        'operator_only',
        'Timeout sweeps are operator-managed'
      );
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
      {
        fetcher,
        emailTransport,
        actionSecret,
        baseUrl: resolveBaseUrl(c),
      },
      accountIdFilter
    );
    return c.json(result);
  });

  const handleOpenAsset = async (c: Context, rawFile: string, defaultExt: 'png' | 'gif') => {
    const isBadge = rawFile.startsWith('b_');
    const withoutPrefix = isBadge ? rawFile.slice(2) : rawFile;
    const isPng = withoutPrefix.endsWith('.png') || (!withoutPrefix.endsWith('.gif') && defaultExt === 'png');
    const emailId = withoutPrefix.replace(/\.(png|gif)$/i, '');

    const bytes = isBadge
      ? SIGNATURE_BADGE_PNG_BYTES
      : isPng
        ? CLEAN_TRANSPARENT_PNG_BYTES
        : TRANSPARENT_GIF_BYTES;
    const headers = isBadge
      ? pngHeadersFor(SIGNATURE_BADGE_PNG_BYTES)
      : isPng
        ? PNG_HEADERS
        : PIXEL_HEADERS;

    const method = c.req.method.toUpperCase();
    const responseBody = method === 'HEAD' ? null : bytes;

    if (publicPolicy) {
      const ip = c.req.header('cf-connecting-ip');
      const email =
        /^em_[0-9a-f]{20}$/.test(emailId) && (await publicPolicy.edge(ip, 'pixel'))
          ? await storage.getEmailById(emailId)
          : null;
      if (!email || !(await publicPolicy.reserve('event', email.account_id))) {
        return new Response(responseBody, { status: 200, headers });
      }
    }

    const work = recordOpenAndEvaluateTriggers(
      storage,
      emailId,
      {
        method,
        userAgent: c.req.header('user-agent') ?? null,
        headers: headersToRecord(c),
        ip: extractClientIp(c),
      },
      {
        fetcher,
        emailTransport,
        actionSecret,
        baseUrl: resolveBaseUrl(c),
      }
    );

    await runWithOptionalWaitUntil(c, work);

    return new Response(responseBody, { status: 200, headers });
  };

  app.get('/a/:assetFile', (c) => handleOpenAsset(c, c.req.param('assetFile'), 'png'));
  app.on('HEAD', '/a/:assetFile', (c) => handleOpenAsset(c, c.req.param('assetFile'), 'png'));

  app.get('/p/:pixelFile', (c) => handleOpenAsset(c, c.req.param('pixelFile'), 'gif'));
  app.on('HEAD', '/p/:pixelFile', (c) => handleOpenAsset(c, c.req.param('pixelFile'), 'gif'));

  const handleClick = async (c: Context) => {
    const linkId = c.req.param('linkId') ?? '';
    if (!linkId) {
      return c.json({ error: 'not_found' }, 404);
    }
    if (
      publicPolicy &&
      (!/^lnk_[0-9a-f]{16}$/.test(linkId) ||
        !(await publicPolicy.edge(c.req.header('cf-connecting-ip'), 'pixel')))
    ) {
      return c.json({ error: 'not_found' }, 404);
    }
    const link = await storage.getLinkById(linkId);
    if (!link) {
      return c.json({ error: 'not_found', message: 'Tracked link not found' }, 404);
    }

    if (publicPolicy) {
      let destination: URL;
      try {
        destination = new URL(link.target_url);
      } catch {
        return c.json({ error: 'not_found' }, 404);
      }
      const plan = await publicPolicy.planFor(link.account_id);
      if (!publicPolicy.allowClick(link.account_id, destination, plan)) {
        return c.json({ error: 'not_found' }, 404);
      }
      if (!(await publicPolicy.reserve('event', link.account_id))) {
        return c.redirect(link.target_url, 302);
      }
    }

    const method = c.req.method.toUpperCase();
    const work = recordClickAndEvaluateTriggers(
      storage,
      linkId,
      {
        method,
        userAgent: c.req.header('user-agent') ?? null,
        headers: headersToRecord(c),
        ip: extractClientIp(c),
      },
      {
        fetcher,
        emailTransport,
        actionSecret,
        baseUrl: resolveBaseUrl(c),
      }
    );

    await runWithOptionalWaitUntil(c, work);

    return c.redirect(link.target_url, 302);
  };

  app.get('/c/:linkId', handleClick);
  app.on('HEAD', '/c/:linkId', handleClick);

  const mcp = createMcpHandlers({
    storage,
    resolveBaseUrl,
    hosted: Boolean(hosted),
    publicHosted: Boolean(publicPolicy),
    requireRegistration,
    track,
    addAlert,
    testAlert,
  });

  app.get('/mcp', mcp.handleGet);
  app.post('/mcp', mcp.handlePost);

  return app;
}
