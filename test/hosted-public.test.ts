import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createHostedPublicPolicy, HOSTED_PLAN_LIMITS } from '../src/core/hosted.js';
import { SqliteAdapter } from '../src/db/sqlite.js';

const CALLBACK = 'https://callbacks.example.test/notifications';
const SELF_HOOK = 'https://my-agent-hook.example.test/webhook';
const NOW = new Date('2026-12-18T00:00:00Z');
const FAKE_SECRET = 'fixture-not-a-credential-at-least-32-characters';

function quotaStore() {
  const counts = new Map<string, number>();
  return {
    reserveHostedQuota: vi.fn(async (scope: string, day: number, max: number) => {
      const key = `${scope}:${day}`;
      const count = counts.get(key) ?? 0;
      if (count >= max) return false;
      counts.set(key, count + 1);
      return true;
    }),
  };
}

function binding(account: string) {
  return JSON.stringify({ [account]: [{ url: CALLBACK, signingSecret: FAKE_SECRET }] });
}

describe('bounded public hosting', () => {
  let storage: SqliteAdapter;
  beforeEach(() => {
    storage = new SqliteAdapter(':memory:');
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    storage.close();
    vi.useRealTimers();
  });

  const mode = (extra: Partial<Parameters<typeof createHostedPublicPolicy>[0]> = {}) =>
    createHostedPublicPolicy({
      storage: quotaStore(),
      limiter: { limit: async () => ({ success: true }) },
      ...extra,
    });
  const makeApp = (policy = mode(), extra: Partial<Parameters<typeof createApp>[0]> = {}) =>
    createApp({ storage, hosted: { publicPolicy: policy }, ...extra });
  const call = (app: ReturnType<typeof createApp>, path: string, body: unknown, key?: string) =>
    app.request(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify(body),
    });
  const obtain = async (app: ReturnType<typeof createApp>) => {
    const r = await call(app, '/v1/register', {});
    expect(r.status).toBe(201);
    return (await r.json()) as { account_id: string; api_key: string };
  };

  it('describes hosted MCP notifications without promising email delivery or background push', async () => {
    const app = makeApp();
    const init = await call(app, '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize' });
    const { result } = await init.json() as { result: { instructions: string } };
    expect(result.instructions).toContain('Email alerts are unavailable on this instance.');
    expect(result.instructions).toContain('while its tab stays open');
    expect(result.instructions).toContain('ntfy delivery is best effort and subject to provider rate limits.');
    const list = await call(app, '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const body = await list.json() as { result: { tools: Array<{ name: string; description: string }> } };
    expect(body.result.tools).toHaveLength(8);
    expect(body.result.tools.find((tool) => tool.name === 'readbell_configure_alerts')?.description)
      .toContain('Email alerts are unavailable on this instance.');
  });

  it('reports configured hosted email in capability discovery, docs and MCP without changing ntfy wording', async () => {
    const app = makeApp(mode(), {
      emailTransport: { provider: 'test', send: async () => ({ ok: true, status: 200 }) },
    });
    const root = await app.request('/');
    expect((await root.json() as any).capabilities).toMatchObject({ email_alerts: true, email_alerts_shared_limits: true });
    for (const path of ['/llms.txt', '/SKILL.md']) {
      const response = await app.request(path);
      const text = await response.text();
      expect(text).toContain('shared daily limits');
      expect(text).toContain('Hosted ntfy delivery is best effort');
      expect(text).not.toContain('Email alerts are unavailable');
    }
    const init = await call(app, '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect((await init.json() as any).result.instructions).toContain('Email alerts require address confirmation');
  });

  it('fails closed when the edge binding is absent and denies signup above the global cap', async () => {
    const unconfigured = makeApp(mode({ limiter: undefined }));
    expect((await call(unconfigured, '/v1/register', {})).status).toBe(429);
    const app = makeApp();
    for (let n = 0; n < 48; n++) await obtain(app);
    expect((await call(app, '/v1/register', {})).status).toBe(429);
    const rpc = await call(app, '/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'readbell_register' },
    });
    expect(((await rpc.json()) as any).result.isError).toBe(true);
  });

  it('limits tracked writes, honors privacy_mode, allows safe HTTPS click tracking, and restricts unsafe links', async () => {
    const store = quotaStore();
    const app = makeApp(mode({ storage: store }));
    const a = await obtain(app);
    const b = await obtain(app);
    expect((await call(app, '/v1/track', { text: 'example' })).status).toBe(401);
    expect((await call(app, '/v1/track', { text: 'x'.repeat(520_000) }, a.api_key)).status).toBe(413);

    // Default hosted mode keeps trimmed subject & rewrites safe HTTPS links (blocking shorteners/exe/punycode)
    for (let i = 0; i < HOSTED_PLAN_LIMITS.free.track; i++) {
      const response = await call(
        app,
        '/v1/track',
        {
          html: '<p><a href="https://example.test/test">safe</a> <a href="https://bit.ly/phish">short</a> <a href="https://example.test/drop.exe">bin</a> <a href="https://xn--pple-43d.com/login">idn</a></p>',
          recipient_hint: 'alice@example.test',
          subject: 'Proposal',
          privacy_mode: i === 1,
        },
        a.api_key
      );
      expect(response.status).toBe(201);
      if (i === 0) {
        const row = (await response.json()) as {
          email_id: string;
          tracked_links: Array<{ original_url: string }>;
        };
        expect(row.tracked_links.map((l) => l.original_url)).toEqual([
          'https://example.test/test',
        ]);
        const stored = await storage.getEmailById(row.email_id);
        expect(stored).toMatchObject({
          recipient_hint: 'alice@example.test',
          subject: 'Proposal',
        });
        expect(
          (
            await app.request('/v1/emails/' + row.email_id, {
              headers: { Authorization: `Bearer ${b.api_key}` },
            })
          ).status
        ).toBe(404);
      }
      if (i === 1) {
        const row = (await response.json()) as { email_id: string };
        const stored = await storage.getEmailById(row.email_id);
        expect(stored).toMatchObject({
          recipient_hint: null,
          subject: null,
          provider_hint: null,
        });
      }
    }

    expect((await call(app, '/v1/track', { text: 'example' }, a.api_key)).status).toBe(429);
    expect((await call(app, '/v1/track', { text: 'example' }, b.api_key)).status).toBe(201);

    const originPolicy = mode({
      clickOrigins: JSON.stringify({ [a.account_id]: ['https://links.example.test'] }),
    });
    expect(
      originPolicy.allowClick(a.account_id, new URL('https://links.example.test/index'), 'free')
    ).toBe(true);
    expect(
      originPolicy.allowClick(a.account_id, new URL('https://other.example.test/index'), 'free')
    ).toBe(false);
    expect(
      originPolicy.allowClick(b.account_id, new URL('https://links.example.test/index'), 'free')
    ).toBe(true);
  });

  it('supports operator webhook bindings, live challenge-verified custom webhooks, and safe preset channels', async () => {
    const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      expect(init?.redirect).toBe('error');
      if (url === SELF_HOOK) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          type?: string;
          challenge?: string;
        };
        if (parsed.type === 'readbell.webhook.verify' && parsed.challenge) {
          return Response.json({ challenge: parsed.challenge });
        }
        return Response.json({ ok: true });
      }
      if (url === CALLBACK) {
        expect(new Headers(init?.headers).get('X-Readbell-Signature')).toMatch(
          /^sha256=[0-9a-f]{64}$/
        );
        return new Response(null, { status: 302 });
      }
      return Response.json({ ok: true });
    });

    const app = makeApp();
    const a = await obtain(app);
    const b = await obtain(app);
    const policy = mode({ webhookBindings: binding(a.account_id), fetcher: fakeFetch });
    const active = makeApp(policy);

    // Unverified webhook URL returning 302 fails live challenge -> 403
    expect(
      (await call(active, '/v1/alerts', { channel: 'webhook', destination: CALLBACK }, b.api_key))
        .status
    ).toBe(403);
    // Operator-bound URL forbids custom secret -> 403
    expect(
      (
        await call(
          active,
          '/v1/alerts',
          { channel: 'webhook', destination: CALLBACK, secret: 'must not be stored' },
          a.api_key
        )
      ).status
    ).toBe(403);
    // Operator-bound URL succeeds without secret -> 201 and stores null secret
    expect(
      (await call(active, '/v1/alerts', { channel: 'webhook', destination: CALLBACK }, a.api_key))
        .status
    ).toBe(201);
    expect((await storage.listAlertTargets(a.account_id))[0]?.secret).toBeNull();

    // Self-serve custom webhook passing challenge-response succeeds -> 201
    expect(
      (
        await call(
          active,
          '/v1/alerts',
          { channel: 'webhook', destination: SELF_HOOK, secret: 'my_webhook_secret_123' },
          b.api_key
        )
      ).status
    ).toBe(201);

    // Self-serve preset channels succeed -> 201
    expect(
      (await call(active, '/v1/alerts', { channel: 'ntfy', destination: 'readbell-topic-demo' }, b.api_key))
        .status
    ).toBe(201);
    expect(
      (
        await call(
          active,
          '/v1/alerts',
          { channel: 'slack', destination: 'https://hooks.slack.com/services/T00/B00/XXX' },
          b.api_key
        )
      ).status
    ).toBe(201);
    expect(
      (
        await call(
          active,
          '/v1/alerts',
          { channel: 'discord', destination: 'https://discord.com/api/webhooks/123456/abcdef' },
          b.api_key
        )
      ).status
    ).toBe(201);
    // Arbitrary non-Slack URL rejected on slack channel
    expect(
      (
        await call(
          active,
          '/v1/alerts',
          { channel: 'slack', destination: 'https://evil.example.test/services/123' },
          b.api_key
        )
      ).status
    ).toBe(403);

    const init = (id: string): RequestInit => ({
      method: 'POST',
      headers: { 'X-Readbell-Timestamp': '1' },
      body: JSON.stringify({ account_id: id }),
    });
    await expect(policy.deliver(CALLBACK, init(b.account_id))).rejects.toThrow(
      'Callback delivery blocked'
    );
    expect((await policy.deliver(CALLBACK, init(a.account_id))).ok).toBe(false);
  });

  it('routes signup to limiter and api/pixel/webhook traffic to burstLimiter when configured', async () => {
    const signupCalls: string[] = [];
    const burstCalls: string[] = [];
    const policy = mode({
      limiter: {
        limit: async ({ key }) => {
          signupCalls.push(key);
          return { success: true };
        },
      },
      burstLimiter: {
        limit: async ({ key }) => {
          burstCalls.push(key);
          return { success: true };
        },
      },
    });
    expect(await policy.edge('1.2.3.4', 'signup')).toBe(true);
    expect(await policy.edge('1.2.3.4', 'api')).toBe(true);
    expect(await policy.edge('1.2.3.4', 'pixel')).toBe(true);
    expect(await policy.edge('1.2.3.4', 'webhook')).toBe(true);
    expect(signupCalls).toEqual(['signup:1.2.3.4']);
    expect(burstCalls).toEqual(['api:1.2.3.4', 'pixel:1.2.3.4', 'webhook:1.2.3.4']);

    const failClosed = mode({ limiter: undefined, burstLimiter: undefined });
    expect(await failClosed.edge('1.2.3.4', 'api')).toBe(false);
    expect(await failClosed.edge('1.2.3.4', 'webhook')).toBe(false);
  });

  it('still 302-redirects tracked clicks when edge rate-limited and skips quota burn on HEAD probes', async () => {
    const store = quotaStore();
    const allowApp = makeApp(mode({ storage: store }));
    const a = await obtain(allowApp);
    const trackedRes = await call(
      allowApp,
      '/v1/track',
      { html: '<p><a href="https://example.test/landing">go</a></p>' },
      a.api_key
    );
    const tracked = (await trackedRes.json()) as {
      email_id: string;
      tracked_links: Array<{ id: string }>;
    };
    const linkId = tracked.tracked_links[0]!.id;

    // Rate-limited edge must STILL redirect recipient instead of returning 404
    const limitedApp = makeApp(
      mode({ storage: store, limiter: { limit: async () => ({ success: false }) } })
    );
    const redir = await limitedApp.request(`/c/${linkId}`, { redirect: 'manual' });
    expect(redir.status).toBe(302);
    expect(redir.headers.get('location')).toBe('https://example.test/landing');

    // HEAD probes must NOT consume daily event quota
    const beforeHeadCalls = store.reserveHostedQuota.mock.calls.filter(
      (c) => String(c[0]).startsWith('event:')
    ).length;
    const headPixel = await allowApp.request(`/a/${tracked.email_id}.png`, { method: 'HEAD' });
    expect(headPixel.status).toBe(200);
    const headClick = await allowApp.request(`/c/${linkId}`, {
      method: 'HEAD',
      redirect: 'manual',
    });
    expect(headClick.status).toBe(302);
    const afterHeadCalls = store.reserveHostedQuota.mock.calls.filter(
      (c) => String(c[0]).startsWith('event:')
    ).length;
    expect(afterHeadCalls).toBe(beforeHeadCalls);
  });
});
