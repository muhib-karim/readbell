import { afterEach, describe, expect, it, vi } from 'vitest';
import { createResendEmailTransport, type OutboundEmail } from '../src/core/email-transport.js';
import { boundHostedEmailTransport } from '../src/core/hosted-email.js';

function setup() {
  const counters = new Map<string, number>();
  const reserveHostedQuota = vi.fn(async (scope: string, day: number, limit: number) => {
    const key = `${scope}:${day}`;
    const used = counters.get(key) ?? 0;
    if (used >= limit) return false;
    counters.set(key, used + 1);
    return true;
  });
  const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(JSON.stringify({ id: 'fixture' }), { status: 200 }),
  );
  const provider = createResendEmailTransport({
    from: 'readBell Alerts <notifications@example.test>',
    apiKey: 'fixture',
    fetcher,
  });
  const transport = boundHostedEmailTransport(provider, { reserveHostedQuota }, 'example-test-secret');
  const base = { to: 'destination@example.test', subject: 'Test', text: 'Test', html: '<p>Test</p>' };
  return { transport, fetcher, reserveHostedQuota, base };
}

describe('hosted email delivery', () => {
  afterEach(() => vi.useRealTimers());

  it('passes plain and HTML mail with unsubscribe headers to the fixed Resend endpoint', async () => {
    const { transport, fetcher, base } = setup();
    const message: OutboundEmail = {
      ...base,
      headers: { 'List-Unsubscribe': '<https://example.test/unsubscribe>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    };
    expect(await transport.send(message)).toMatchObject({ ok: true, status: 200 });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer fixture' } });
    expect(JSON.parse(String(init?.body))).toEqual({ ...message, to: [base.to], from: 'readBell Alerts <notifications@example.test>' });
  });

  it('bounds verification to two requests per Gmail inbox even across aliases; does not store the address', async () => {
    const { transport, fetcher, reserveHostedQuota, base } = setup();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T23:59:59Z'));
    for (const to of ['some.one@gmail.com', 'someone+one@googlemail.com']) {
      expect((await transport.send({ ...base, purpose: 'verification', to })).ok).toBe(true);
    }
    expect((await transport.send({ ...base, purpose: 'verification', to: 'someone@gmail.com' })).status).toBe(429);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(reserveHostedQuota.mock.calls.every(([scope]) => !scope.includes('@'))).toBe(true);
    vi.setSystemTime(new Date('2026-12-20T00:00:00Z'));
    expect((await transport.send({ ...base, purpose: 'verification', to: 'someone@gmail.com' })).ok).toBe(true);
  });

  it('limits concurrent requests to 80 alerts and 10 verifications globally', async () => {
    const { transport, fetcher, base } = setup();
    const alerts = await Promise.all(Array.from({ length: 100 }, (_, i) => transport.send({ ...base, to: `target${i}@example.test` })));
    const verifications = await Promise.all(Array.from({ length: 15 }, (_, i) => transport.send({ ...base, purpose: 'verification', to: `target${i}@example.test` })));
    expect(alerts.filter((result) => result.ok)).toHaveLength(80);
    expect(verifications.filter((result) => result.ok)).toHaveLength(10);
    expect(fetcher).toHaveBeenCalledTimes(90);
  });

  it('limits one inbox to ten alerts a day and never sends if quota storage fails', async () => {
    const { transport, fetcher, reserveHostedQuota, base } = setup();
    const results = await Promise.all(Array.from({ length: 12 }, () => transport.send(base)));
    expect(results.filter((result) => result.ok)).toHaveLength(10);
    reserveHostedQuota.mockRejectedValueOnce(new Error('private database details'));
    expect(await transport.send({ ...base, to: 'elsewhere@example.test' })).toEqual({ ok: false, status: 503, error: 'Hosted email is temporarily unavailable.' });
    expect(fetcher).toHaveBeenCalledTimes(10);
  });
});
