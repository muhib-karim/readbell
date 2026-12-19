import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../src/worker.js';

const branded = 'https://readbell.muhibkarim.me';
const html = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const ctx = {} as Parameters<typeof worker.fetch>[2];
const env = { DB: {}, PUBLIC_BASE_URL: branded } as unknown as Env;
const send = (path: string, options?: RequestInit) => worker.fetch(new Request(branded + path, options), env, ctx);
const file = (name: string) => readFile(new URL(`../docs/${name}`, import.meta.url));

describe('branded landing without API route changes or an Assets binding', () => {
  it('serves unmodified canonical landing HTML, with GET/HEAD and no redirect', async () => {
    const res = await send('/?campaign=example', { headers: { Accept: html } });
    expect(res.status).toBe(200);
    expect(res.headers.get('Location')).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Vary')).toContain('Accept');
    const landing = Buffer.from(await res.arrayBuffer());
    expect(landing).toEqual(await file('index.html'));
    expect(landing.toString('utf8')).toContain('<link rel="canonical" href="' + branded + '/"');
    expect(landing.toString('utf8')).toContain('best-effort ntfy delivery, which the external provider can rate-limit. Hosted email is subject to shared daily limits.');
    const head = await send('/', { method: 'HEAD', headers: { Accept: html } });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('keeps root JSON for default, machine and explicitly authenticated requests', async () => {
    for (const headers of [undefined, { Accept: '*/*' }, { Accept: 'text/html;q=0,*/*' },
      { Accept: 'application/json,text/html;q=.2' }, { Accept: html, Authorization: 'Bearer synthetic' }] as Array<HeadersInit | undefined>) {
      const res = await send('/', { headers });
      expect(res.headers.get('Vary')).toContain('Accept');
      expect(await res.json()).toMatchObject({ service_id: 'readbell', mcp: branded + '/mcp' });
    }
    for (const origin of ['https://worker.example.test', 'https://readbell-billing-sandbox.example.test', 'http://readbell.muhibkarim.me']) {
      expect(await (await worker.fetch(new Request(origin, { headers: { Accept: html } }), env, ctx)).json())
        .toMatchObject({ service_id: 'readbell' });
      expect((await worker.fetch(new Request(origin + '/styles.css'), env, ctx)).status).toBe(404);
    }
  });

  it('serves exactly the reviewed landing assets, including binary bytes', async () => {
    for (const [p, ct] of [['styles.css', 'text/css'], ['app.js', 'text/javascript'], ['privacy.html', 'text/html'],
      ['sitemap.xml', 'application/xml'], ['robots.txt', 'text/plain'],
      ['assets/favicon.svg', 'image/svg+xml'], ['assets/readbell-poster.png', 'image/png']]) {
      const res = await send('/' + p);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain(ct);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(await file(p));
    }
    expect((await send('/index.html')).status).toBe(404);
    expect((await send('/not-bundled.html')).status).toBe(404);
  });

  it('redirects the branded privacy alias to the canonical privacy page for GET and HEAD', async () => {
    for (const method of ['GET', 'HEAD']) {
      const res = await send('/privacy?ref=example', { method });
      expect(res.status).toBe(308);
      expect(res.headers.get('Location')).toBe(branded + '/privacy.html');
      expect(await res.text()).toBe('');
    }
    expect((await send('/privacy', { method: 'POST' })).status).toBe(404);
    expect((await worker.fetch(new Request('https://worker.example.test/privacy'), env, ctx)).status).toBe(404);
  });

  it('leaves MCP, machine docs, health and billing with the established router', async () => {
    const headers = { Accept: html };
    expect((await send('/mcp', { headers })).status).toBe(200);
    expect(await (await send('/llms.txt', { headers })).text()).toContain(branded + '/mcp');
    expect(await (await send('/SKILL.md', { headers })).text()).toContain('readbell_wrap_email');
    expect((await send('/health', { headers })).status).toBe(200);
    expect((await send('/billing/complete', { headers })).status).toBe(503);
    expect((await send('/billing/complete.js', { headers })).status).toBe(503);
    expect((await send('/v1/billing/claim', { method: 'POST', headers })).status).toBe(503);
    expect((await send('/v1/webhooks/stripe', { method: 'POST', headers })).status).toBe(400);
    expect((await send('/v1/events', { headers })).status).toBe(401);
    expect((await send('/', { method: 'POST', headers })).status).toBe(404);

    // Ensure Live Console assets do not collide with the branded landing page's /app.js
    const consoleHtml = await send('/app', { headers });
    expect(consoleHtml.status).toBe(200);
    const consoleBody = await consoleHtml.text();
    expect(consoleBody).toContain('/console.css');
    expect(consoleBody).toContain('/console.js');
    const consoleJs = await send('/console.js');
    expect(consoleJs.status).toBe(200);
    expect(await consoleJs.text()).toContain('readbell.console.apiKey.v1');
    const consoleCss = await send('/console.css');
    expect(consoleCss.status).toBe(200);
    expect(await consoleCss.text()).toContain('#C62828');
  });
});
