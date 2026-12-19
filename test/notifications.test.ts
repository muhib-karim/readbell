import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { EmailTransport, OutboundEmail } from '../src/core/email-transport.js';
import {
  CLEAN_TRANSPARENT_PNG_BYTES,
  SIGNATURE_BADGE_PNG_BYTES,
} from '../src/core/pixel.js';
import { SqliteAdapter } from '../src/db/sqlite.js';

describe('readBell notifications, email alerts, assets, and live console', () => {
  let storage: SqliteAdapter;
  let sentEmails: OutboundEmail[];
  let httpCalls: Array<{ url: string; status: number; body: string }>;
  let nextHttpStatus: number;
  let app: ReturnType<typeof createApp>;

  const HUMAN_UA =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T10:00:00.000Z'));
    storage = new SqliteAdapter(':memory:');
    sentEmails = [];
    httpCalls = [];
    nextHttpStatus = 200;

    const emailTransport: EmailTransport = {
      provider: 'memory',
      async send(msg) {
        sentEmails.push(msg);
        return { ok: true, status: 200 };
      },
    };

    app = createApp({
      storage,
      baseUrl: 'https://readbell.example.dev',
      actionSecret: 'unit-test-action-secret-at-least-32-chars',
      emailTransport,
      fetcher: async (input, init) => {
        const url = String(input);
        httpCalls.push({
          url,
          status: nextHttpStatus,
          body: typeof init?.body === 'string' ? init.body : '',
        });
        return new Response('ok', { status: nextHttpStatus });
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    storage.close();
  });

  async function register() {
    const res = await app.request('/v1/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'notif-test' }),
    });
    expect(res.status).toBe(201);
    return (await res.json()) as { api_key: string; account_id: string };
  }

  function readPngDims(bytes: Uint8Array) {
    expect(Array.from(bytes.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }

  it('serves valid >180B 2x2 clean PNG and >300B 16x16 signature badge PNG on /a/ for GET and HEAD', async () => {
    expect(CLEAN_TRANSPARENT_PNG_BYTES.byteLength).toBeGreaterThan(180);
    expect(readPngDims(CLEAN_TRANSPARENT_PNG_BYTES)).toEqual({ width: 2, height: 2 });

    expect(SIGNATURE_BADGE_PNG_BYTES.byteLength).toBeGreaterThan(300);
    expect(readPngDims(SIGNATURE_BADGE_PNG_BYTES)).toEqual({ width: 16, height: 16 });

    const cleanRes = await app.request('/a/em_test123.png', {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(cleanRes.status).toBe(200);
    expect(cleanRes.headers.get('content-type')).toBe('image/png');
    expect(cleanRes.headers.get('cache-control')).toContain('no-store');
    expect(new Uint8Array(await cleanRes.arrayBuffer())).toEqual(
      CLEAN_TRANSPARENT_PNG_BYTES
    );

    const badgeRes = await app.request('/a/b_em_test123.png', {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(badgeRes.status).toBe(200);
    expect(new Uint8Array(await badgeRes.arrayBuffer())).toEqual(
      SIGNATURE_BADGE_PNG_BYTES
    );

    const headRes = await app.request('/a/em_test123.png', { method: 'HEAD' });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe('');
  });

  it('enforces email double opt-in, sends RFC 8058 alert emails, and honors mute, cooldown, and one-click unsubscribe', async () => {
    const { api_key } = await register();

    // 1. Add email notification target -> pending verification, sends verification email
    const addEmail = await app.request('/v1/alerts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'email',
        destination: 'founder@example.com',
        cooldown_minutes: 15,
      }),
    });
    expect(addEmail.status).toBe(201);
    const emailTarget = (await addEmail.json()) as { target_id: string; verified: boolean };
    expect(emailTarget.verified).toBe(false);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]!.headers?.['List-Unsubscribe']).toBeUndefined();
    const verifyMatch = sentEmails[0]!.text.match(
      /https:\/\/readbell\.example\.dev(\/v1\/alerts\/verify\?token=[^\s]+)/
    );
    expect(verifyMatch).not.toBeNull();

    // 2. Wrap email & fire human open BEFORE verification -> NO alert email sent yet
    const wrapRes = await app.request('/v1/track', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        html: '<p>Check <a href="https://example.com/deck">our deck</a></p>',
        recipient_hint: 'investor@example.com',
        subject: 'Seed Deck',
      }),
    });
    const wrapped = (await wrapRes.json()) as {
      email_id: string;
      tracked_links: Array<{ id: string }>;
    };

    vi.advanceTimersByTime(30_000);
    await app.request(`/a/${wrapped.email_id}.png`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(sentEmails).toHaveLength(1);

    // 3. GET verification URL renders confirmation page WITHOUT mutating DB; POST activates target
    const verifyGet = await app.request(verifyMatch![1]!);
    expect(verifyGet.status).toBe(200);
    const verifyGetHtml = await verifyGet.text();
    expect(verifyGetHtml).toContain('<form method="POST"');
    expect(verifyGetHtml).not.toContain('Email alerts verified');

    const verifyRes = await app.request(verifyMatch![1]!, { method: 'POST' });
    expect(verifyRes.status).toBe(200);
    expect(await verifyRes.text()).toContain('Email alerts verified');

    const testRes = await app.request(`/v1/alerts/${emailTarget.target_id}/test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${api_key}` },
    });
    expect(testRes.status).toBe(200);
    expect(sentEmails).toHaveLength(2);

    // Human open -> dispatches alert email with RFC 8058 headers + mute URL + unsubscribe URL
    // Advance >30m after pre-verification open so open #3 below stays outside the 30m hot_interest window
    vi.advanceTimersByTime(31 * 60_000);
    await app.request(`/a/${wrapped.email_id}.png`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(sentEmails).toHaveLength(3);
    const alertMail = sentEmails[2]!;
    expect(alertMail.headers?.['Auto-Submitted']).toBe('auto-generated');
    expect(alertMail.headers?.['List-Unsubscribe-Post']).toBe(
      'List-Unsubscribe=One-Click'
    );
    expect(alertMail.headers?.['List-Unsubscribe']).toContain('/v1/alerts/unsubscribe?token=');

    // 4. Repeat plain open within 15m cooldown -> suppressed!
    vi.advanceTimersByTime(5 * 60_000);
    await app.request(`/a/${wrapped.email_id}.png`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(sentEmails).toHaveLength(3);

    // 5. Link click bypasses cooldown and fires alert!
    await app.request(`/c/${wrapped.tracked_links[0]!.id}`, {
      headers: {
        'User-Agent': HUMAN_UA,
        'sec-fetch-user': '?1',
        'sec-fetch-mode': 'navigate',
      },
    });
    expect(sentEmails.length).toBeGreaterThanOrEqual(4);

    // 6. GET signed mute link shows confirmation form WITHOUT mutating; POST mutes email
    const muteMatch = alertMail.text.match(
      /https:\/\/readbell\.example\.dev(\/v1\/emails\/mute\?token=[^\s]+)/
    );
    expect(muteMatch).not.toBeNull();
    const muteGet = await app.request(muteMatch![1]!);
    expect(muteGet.status).toBe(200);
    expect(await muteGet.text()).toContain('<form method="POST"');

    const muteRes = await app.request(muteMatch![1]!, { method: 'POST' });
    expect(muteRes.status).toBe(200);

    const countBeforeMutedOpen = sentEmails.length;
    vi.advanceTimersByTime(25 * 3600_000);
    await app.request(`/a/${wrapped.email_id}.png`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(sentEmails).toHaveLength(countBeforeMutedOpen);

    // Unmute via API & unsubscribe via RFC 8058 POST
    expect(
      (
        await app.request(`/v1/emails/${wrapped.email_id}/mute`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${api_key}` },
        })
      ).status
    ).toBe(200);

    const unsubMatch = alertMail.text.match(
      /https:\/\/readbell\.example\.dev(\/v1\/alerts\/unsubscribe\?token=[^\s]+)/
    );
    const unsubRes = await app.request(unsubMatch![1]!, { method: 'POST' });
    expect(unsubRes.status).toBe(200);
    expect(await unsubRes.json()).toMatchObject({ unsubscribed: true });

    vi.advanceTimersByTime(25 * 3600_000);
    await app.request(`/a/${wrapped.email_id}.png`, {
      headers: { 'User-Agent': HUMAN_UA },
    });
    expect(sentEmails).toHaveLength(countBeforeMutedOpen);
  });

  it('circuit-breaks failing Discord 404 targets immediately and webhook targets after 5 failures', async () => {
    const { api_key } = await register();

    const discordRes = await app.request('/v1/alerts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'discord',
        destination: 'https://discord.com/api/webhooks/12345/badtoken',
        cooldown_minutes: 0,
      }),
    });
    const discordId = ((await discordRes.json()) as { target_id: string }).target_id;

    const hookRes = await app.request('/v1/alerts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${api_key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'webhook',
        destination: 'https://flaky.example.test/hook',
        cooldown_minutes: 0,
      }),
    });
    const hookId = ((await hookRes.json()) as { target_id: string }).target_id;

    const wrapped = (await (
      await app.request('/v1/track', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: 'Circuit test', track_clicks: false }),
      })
    ).json()) as { email_id: string };

    vi.advanceTimersByTime(30_000);
    nextHttpStatus = 404;
    await app.request(`/a/${wrapped.email_id}.png`, {
      headers: { 'User-Agent': HUMAN_UA },
    });

    // Discord disabled after single 404; webhook still enabled with 1 failure
    let targets = (await (
      await app.request('/v1/alerts', {
        headers: { Authorization: `Bearer ${api_key}` },
      })
    ).json()) as {
      targets: Array<{ target_id: string; enabled: boolean; consecutive_failures: number }>;
    };
    expect(targets.targets.find((t) => t.target_id === discordId)?.enabled).toBe(false);
    expect(targets.targets.find((t) => t.target_id === hookId)).toMatchObject({
      enabled: true,
      consecutive_failures: 1,
    });

    // 4 more failures trip the webhook circuit breaker at 5
    nextHttpStatus = 500;
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(5_000);
      await app.request(`/a/${wrapped.email_id}.png`, {
        headers: { 'User-Agent': HUMAN_UA },
      });
    }
    targets = (await (
      await app.request('/v1/alerts', {
        headers: { Authorization: `Bearer ${api_key}` },
      })
    ).json()) as typeof targets;
    expect(targets.targets.find((t) => t.target_id === hookId)).toMatchObject({
      enabled: false,
      consecutive_failures: 5,
    });
  });

  it('serves /app console assets with strict CSP + no-transform and authenticated /v1/stream SSE', async () => {
    const htmlRes = await app.request('/app');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('Cache-Control')).toContain('no-transform');
    expect(htmlRes.headers.get('Content-Security-Policy')).toContain("script-src 'self'");
    expect(htmlRes.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    const htmlBody = await htmlRes.text();
    expect(htmlBody).toContain('/console.js');
    expect(htmlBody).toContain('/console.css');
    expect(htmlBody).not.toMatch(/\s(?:style|on\w+)=/i);

    const cssRes = await app.request('/console.css');
    expect(cssRes.status).toBe(200);
    expect(await cssRes.text()).toContain('#C62828');

    const jsRes = await app.request('/console.js');
    expect(jsRes.status).toBe(200);
    expect(await jsRes.text()).toContain('/v1/alerts');

    // /v1/stream requires Bearer auth
    expect((await app.request('/v1/stream')).status).toBe(401);
  });

  it('upgrades a legacy v0.1 SQLite database cleanly without crashing on missing columns', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { DatabaseSync } = await import('node:sqlite');
    const { readFileSync } = await import('node:fs');
    const dir = mkdtempSync(join(tmpdir(), 'rb-v01-upgrade-'));
    try {
      const dbPath = join(dir, 'readbell.db');
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
      legacy.close();
      const upgraded = new SqliteAdapter(dbPath);
      expect(await upgraded.listEmailsByAccount('acc_missing')).toEqual([]);
      upgraded.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
