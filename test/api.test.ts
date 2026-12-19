import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { hmacSha256Hex } from '../src/core/crypto.js';
import { TRANSPARENT_GIF_BYTES } from '../src/core/pixel.js';
import { SqliteAdapter } from '../src/db/sqlite.js';

interface RecordedFetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

describe('Readbell REST API & Triggers', () => {
  let storage: SqliteAdapter;
  let calls: RecordedFetchCall[];
  let app: ReturnType<typeof createApp>;

  const HUMAN_UA =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T10:00:00.000Z'));

    storage = new SqliteAdapter(':memory:');
    calls = [];

    const mockFetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hdrs: Record<string, string> = {};
      if (init?.headers) {
        for (const [k, v] of Object.entries(
          init.headers as Record<string, string>
        )) {
          hdrs[k.toLowerCase()] = v;
        }
      }
      calls.push({
        url,
        method: init?.method ?? 'GET',
        headers: hdrs,
        body: typeof init?.body === 'string' ? init.body : '',
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    app = createApp({
      storage,
      baseUrl: 'https://readbell.example.dev',
      allowLocalWebhooks: false,
      fetcher: mockFetch,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    storage.close();
  });

  async function register(label = 'instinct') {
    const res = await app.request('/v1/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    });
    expect(res.status).toBe(201);
    return (await res.json()) as { api_key: string; account_id: string };
  }

  it('serves health, llms.txt, and SKILL.md with dynamic baseUrl', async () => {
    const health = await app.request('/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, service: 'readBell' });

    const llms = await app.request('/llms.txt');
    expect(llms.status).toBe(200);
    const llmsBody = await llms.text();
    expect(llmsBody).toContain('https://readbell.example.dev/mcp');
    expect(llmsBody).toContain('is_html: true');

    const skill = await app.request('/SKILL.md');
    expect(skill.status).toBe(200);
    expect(await skill.text()).toContain('readbell_wrap_email');
  });

  it('rejects private/SSRF webhook destinations', async () => {
    const { api_key } = await register();

    for (const badUrl of [
      'http://127.0.0.1:8080/hook',
      'http://169.254.169.254/latest/meta-data',
      'http://localhost:3000/hook',
      'http://10.0.0.5/hook',
    ]) {
      const res = await app.request('/v1/alerts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ channel: 'webhook', destination: badUrl }),
      });
      expect(res.status).toBe(400);
    }
  });

  it('tracks pixel opens, filters noise, fires hot_interest and reopened_after_silence, and signs webhooks', async () => {
    const { api_key } = await register();

    // Configure signed webhook, Telegram, and ntfy targets
    const webhookRes = await app.request('/v1/alerts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'webhook',
        destination: 'https://agent-hook.example.com/events',
        secret: 'whsec_test_123',
        human_only: true,
      }),
    });
    expect(webhookRes.status).toBe(201);

    const tgRes = await app.request('/v1/alerts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'telegram',
        destination: '123456:ABC_TOKEN:998877',
      }),
    });
    expect(tgRes.status).toBe(201);

    const ntfyRes = await app.request('/v1/alerts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'ntfy',
        destination: 'readbell-alerts-demo',
      }),
    });
    expect(ntfyRes.status).toBe(201);

    // Confirm sensitive secrets/tokens are masked on GET /v1/alerts
    const listAlerts = await app.request('/v1/alerts', {
      headers: { Authorization: `Bearer ${api_key}` },
    });
    const alertsJson = (await listAlerts.json()) as {
      targets: { channel: string; destination: string; has_secret: boolean }[];
    };
    const tgListed = alertsJson.targets.find((t) => t.channel === 'telegram');
    expect(tgListed?.destination).toBe('***:998877');

    // Wrap email
    const trackRes = await app.request('/v1/track', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        html: '<p>See <a href="https://example.com/pricing">pricing</a></p>',
        recipient_hint: 'alice@example.com',
        subject: 'Q3 Proposal',
        provider_hint: 'proton',
      }),
    });
    expect(trackRes.status).toBe(201);
    const wrapped = (await trackRes.json()) as {
      email_id: string;
      pixel_url: string;
      tracked_links: { id: string; tracked_url: string }[];
    };

    // 1. Immediate hit within 20s -> self_open (suppressed from human_only alerts)
    const pixelRes0 = await app.request(`/p/${wrapped.email_id}.gif`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(pixelRes0.status).toBe(200);
    expect(pixelRes0.headers.get('content-type')).toBe('image/gif');
    expect(pixelRes0.headers.get('cache-control')).toContain('no-store');
    const bytes = new Uint8Array(await pixelRes0.arrayBuffer());
    expect(bytes).toEqual(TRANSPARENT_GIF_BYTES);
    expect(calls).toHaveLength(0);

    // 2. Apple MPP prefetch -> suppressed from human_only alerts
    vi.advanceTimersByTime(30_000);
    await app.request(`/p/${wrapped.email_id}.gif`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    expect(calls).toHaveLength(0);

    // 3. Human open #1 -> triggers email.opened to webhook, telegram, ntfy
    vi.advanceTimersByTime(30_000);
    await app.request(`/p/${wrapped.email_id}.gif`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(calls.length).toBe(3);

    const whCall = calls.find((c) => c.url === 'https://agent-hook.example.com/events')!;
    expect(whCall.headers['x-readbell-event']).toBe('email.opened');
    const ts = whCall.headers['x-readbell-timestamp']!;
    const expectedSig = await hmacSha256Hex('whsec_test_123', `${ts}.${whCall.body}`);
    expect(whCall.headers['x-readbell-signature']).toBe(`sha256=${expectedSig}`);

    const tgCall = calls.find((c) => c.url.includes('api.telegram.org'))!;
    expect(tgCall.url).toContain('/bot123456:ABC_TOKEN/sendMessage');
    expect(JSON.parse(tgCall.body)).toMatchObject({ chat_id: '998877' });

    const ntfyCall = calls.find((c) => c.url === 'https://ntfy.sh/readbell-alerts-demo')!;
    expect(ntfyCall.headers['title']).toBe('Readbell: email.opened');

    // 4. Two more human opens within 30m -> open #3 fires email.hot_interest
    calls = [];
    vi.advanceTimersByTime(120_000);
    await app.request(`/p/${wrapped.email_id}.gif`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    vi.advanceTimersByTime(120_000);
    await app.request(`/p/${wrapped.email_id}.gif`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    const webhookEventsAfter3 = calls
      .filter((c) => c.url === 'https://agent-hook.example.com/events')
      .map((c) => c.headers['x-readbell-event']);
    expect(webhookEventsAfter3).toContain('email.hot_interest');

    // 5. Re-open 25 hours later -> fires email.reopened_after_silence
    calls = [];
    vi.advanceTimersByTime(25 * 3600 * 1000);
    await app.request(`/p/${wrapped.email_id}.gif`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    const reopenedEvents = calls
      .filter((c) => c.url === 'https://agent-hook.example.com/events')
      .map((c) => c.headers['x-readbell-event']);
    expect(reopenedEvents).toEqual(['email.opened', 'email.reopened_after_silence']);

    // 6. Click redirect returns 302 to original URL
    const linkId = wrapped.tracked_links[0]!.id;
    const clickRes = await app.request(`/c/${linkId}`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(clickRes.status).toBe(302);
    expect(clickRes.headers.get('location')).toBe('https://example.com/pricing');

    // 7. human_only=true vs human_only=false event polling
    const humanEventsRes = await app.request('/v1/events?human_only=true', {
      headers: { Authorization: `Bearer ${api_key}` },
    });
    const humanEvents = (await humanEventsRes.json()) as {
      events: { classification: string }[];
    };
    expect(
      humanEvents.events.every((e) => e.classification === 'human_likely')
    ).toBe(true);

    const allEventsRes = await app.request('/v1/events?human_only=false', {
      headers: { Authorization: `Bearer ${api_key}` },
    });
    const allEvents = (await allEventsRes.json()) as {
      events: { classification: string }[];
    };
    expect(
      allEvents.events.some((e) => e.classification === 'apple_mpp_prefetch')
    ).toBe(true);
    expect(allEvents.events.some((e) => e.classification === 'self_open')).toBe(
      true
    );
  });

  it('triggers email.unopened_timeout unless marked replied', async () => {
    const { api_key } = await register('grokbot');

    await app.request('/v1/alerts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'webhook',
        destination: 'https://agent-hook.example.com/wake',
      }),
    });

    // Email A: stays unopened and unreplied
    const resA = await app.request('/v1/track', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: 'Follow up test A',
        subject: 'Checking in A',
        unopened_timeout_hours: 48,
      }),
    });
    const emailA = (await resA.json()) as { email_id: string };

    // Email B: marked replied before timeout
    const resB = await app.request('/v1/track', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: 'Follow up test B',
        subject: 'Checking in B',
        unopened_timeout_hours: 48,
      }),
    });
    const emailB = (await resB.json()) as { email_id: string };

    const replyRes = await app.request(`/v1/emails/${emailB.email_id}/replied`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${api_key}` },
    });
    expect(replyRes.status).toBe(200);

    // Advance 49 hours and trigger timeout sweep
    vi.advanceTimersByTime(49 * 3600 * 1000);
    const cronRes = await app.request('/v1/cron/check-timeouts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${api_key}` },
    });
    expect(cronRes.status).toBe(200);
    const cronJson = (await cronRes.json()) as {
      processed: number;
      email_ids: string[];
    };
    expect(cronJson.processed).toBe(1);
    expect(cronJson.email_ids).toEqual([emailA.email_id]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers['x-readbell-event']).toBe('email.unopened_timeout');
  });

  it('serves /v1/account in self-hosted mode, /favicon.ico 204, and /app with inline SVG favicon', async () => {
    expect((await app.request('/v1/account')).status).toBe(401);
    const { account_id, api_key } = await register('console-check');
    const acctRes = await app.request('/v1/account', {
      headers: { Authorization: `Bearer ${api_key}` },
    });
    expect(acctRes.status).toBe(200);
    expect(await acctRes.json()).toEqual({
      account_id,
      plan: 'self_hosted',
      daily_limits: null,
      capabilities: {
        email_alerts: false,
        outbound_alerts: true,
        registration_open: true,
        sse_live: true,
      },
    });

    const favRes = await app.request('/favicon.ico');
    expect(favRes.status).toBe(204);

    const appRes = await app.request('/app');
    expect(appRes.status).toBe(200);
    expect(appRes.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(await appRes.text()).toContain('data:image/svg+xml');
  });

  it('masks Slack and Discord secret URLs on GET /v1/alerts and tracks proxied_prefetch_only in GET /v1/emails', async () => {
    const { api_key } = await register('mask-and-proxy');
    await app.request('/v1/alerts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${api_key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'slack',
        destination: 'https://hooks.slack.com/services/T123/B456/SECRETTOKEN',
      }),
    });
    await app.request('/v1/alerts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${api_key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'discord',
        destination: 'https://discord.com/api/webhooks/987654/DISCORDSECRET',
      }),
    });
    const listRes = await app.request('/v1/alerts', {
      headers: { Authorization: `Bearer ${api_key}` },
    });
    const targets = ((await listRes.json()) as { targets: Array<{ channel: string; destination: string }> }).targets;
    const slack = targets.find((t) => t.channel === 'slack')!;
    const discord = targets.find((t) => t.channel === 'discord')!;
    expect(slack.destination).not.toContain('SECRETTOKEN');
    expect(discord.destination).not.toContain('DISCORDSECRET');

    // Wrap email & trigger Apple MPP prefetch -> GET /v1/emails must report proxied_prefetch_only
    const wrap = (await (
      await app.request('/v1/track', {
        method: 'POST',
        headers: { Authorization: `Bearer ${api_key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Proxy state test', subject: 'MPP Check' }),
      })
    ).json()) as { email_id: string };
    vi.advanceTimersByTime(10_000);
    await app.request(`/a/${wrap.email_id}.png`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const emailsJson = (await (
      await app.request('/v1/emails', { headers: { Authorization: `Bearer ${api_key}` } })
    ).json()) as { emails: Array<{ email_id: string; engagement_state: string; proxy_open_count: number }> };
    const found = emailsJson.emails.find((e) => e.email_id === wrap.email_id)!;
    expect(found.proxy_open_count).toBe(1);
    expect(found.engagement_state).toBe('proxied_prefetch_only');
  });
});
