import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import type { StorageAdapter } from './db/adapter.js';
import type { AccountRecord, FetchLike } from './types.js';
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

export function createApp(options: CreateAppOptions) {
  const app = new Hono();
  const { storage } = options;
  const allowLocalWebhooks = options.allowLocalWebhooks ?? false;
  const fetcher = options.fetcher ?? fetch;
  const resolveBaseUrl = resolveBaseUrlFactory(options.baseUrl);

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Cron-Secret', 'Accept'],
    })
  );

  app.onError((err, c) => {
    if (err instanceof ServiceError) {
      return c.json({ error: err.code, message: err.message }, err.status as 400);
    }
    return c.json(
      {
        error: 'internal_error',
        message: err instanceof Error ? err.message : 'Unexpected server error',
      },
      500
    );
  });

  app.get('/health', (c) =>
    c.json({ ok: true, service: 'readbell', version: '0.1.0' })
  );

  app.get('/', (c) => {
    const baseUrl = resolveBaseUrl(c);
    return c.json({
      service: 'Readbell',
      version: '0.1.0',
      description:
        'Email-agnostic open & click tracking with bot filtering, push alerts, and follow-up triggers for AI agents.',
      llms_txt: `${baseUrl}/llms.txt`,
      skill_md: `${baseUrl}/SKILL.md`,
      mcp: `${baseUrl}/mcp`,
      project_site: 'https://muhib-karim.github.io/readbell',
      github: 'https://github.com/muhib-karim/readbell',
    });
  });

  app.get('/llms.txt', (c) =>
    c.text(renderLlmsTxt(resolveBaseUrl(c)), 200, {
      'Content-Type': 'text/plain; charset=utf-8',
    })
  );

  app.get('/SKILL.md', (c) =>
    c.text(renderSkillMd(resolveBaseUrl(c)), 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
    })
  );

  app.post('/v1/register', async (c) => {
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
    return c.json(created, 201);
  });

  app.post('/v1/track', async (c) => {
    const account = await requireAccount(storage, c);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ServiceError(400, 'invalid_json', 'Request body must be valid JSON');
    }
    const tracked = await wrapEmail(storage, account, resolveBaseUrl(c), body);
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
    const created = await addAlertTarget(storage, account, body, allowLocalWebhooks);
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
    const link = await storage.getLinkById(linkId);
    if (!link) {
      return c.json({ error: 'not_found', message: 'Tracked link not found' }, 404);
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
    allowLocalWebhooks,
  });

  app.get('/mcp', mcp.handleGet);
  app.post('/mcp', mcp.handlePost);

  return app;
}
