import { describe, expect, it } from 'vitest';
import { instrumentEmail } from '../src/core/html.js';

describe('instrumentEmail', () => {
  it('defaults to clean 2x2 PNG mode without opacity:0, display:none, or width=1 attributes', async () => {
    let counter = 0;
    const result = await instrumentEmail({
      html: `<html><body><p>Check <a href="https://example.com/proposal?v=1&amp;ref=mail">our proposal</a>, <a href="mailto:alice@example.com">email me</a>, <a href="#top">top</a>, <a href="https://example.com/unsub">Unsubscribe</a>, and <a href="javascript:alert(1)">bad</a>.</p></body></html>`,
      baseUrl: 'https://track.example.org/',
      emailId: 'em_123',
      trackClicks: true,
      registerLink: async () => `lnk_${++counter}`,
    });

    expect(result.pixelMode).toBe('clean');
    expect(result.pixelUrl).toBe('https://track.example.org/a/em_123.png');
    expect(result.trackedLinks).toHaveLength(1);
    expect(result.trackedLinks[0]).toEqual({
      id: 'lnk_1',
      original_url: 'https://example.com/proposal?v=1&ref=mail',
      tracked_url: 'https://track.example.org/c/lnk_1',
      label: 'our proposal',
    });

    expect(result.trackedHtml).toContain(
      '<a href="https://track.example.org/c/lnk_1">our proposal</a>'
    );
    expect(result.trackedHtml).toContain('href="mailto:alice@example.com"');
    expect(result.trackedHtml).toContain('href="#top"');
    expect(result.trackedHtml).toContain('href="https://example.com/unsub"');
    expect(result.trackedHtml).toContain('href="javascript:alert(1)"');
    expect(result.trackedHtml).toContain(
      '<img src="https://track.example.org/a/em_123.png"'
    );
    expect(result.trackedHtml).not.toContain('opacity:0');
    expect(result.trackedHtml).not.toContain('display:none');
    expect(result.trackedHtml).not.toContain('width="1"');
    expect(result.trackedHtml).not.toContain('height="1"');
    expect(result.trackedHtml.endsWith('</body></html>')).toBe(true);
  });

  it('supports signature_badge mode without wrapping the badge image in an anchor', async () => {
    const result = await instrumentEmail({
      text: 'Hello Spark user',
      baseUrl: 'https://track.example.org',
      emailId: 'em_badge',
      trackClicks: false,
      pixelMode: 'signature_badge',
      badgeText: 'Tracked <with> readBell',
      registerLink: async () => 'lnk_unused',
    });

    expect(result.pixelMode).toBe('signature_badge');
    expect(result.pixelUrl).toBe('https://track.example.org/a/b_em_badge.png');
    expect(result.trackedHtml).toContain(
      '<img src="https://track.example.org/a/b_em_badge.png" width="16" height="16"'
    );
    expect(result.trackedHtml).toContain('Tracked &lt;with&gt; readBell');
    expect(result.trackedHtml).not.toMatch(/<a\b[^>]*>\s*<img[^>]*b_em_badge/);
  });

  it('supports classic 1x1 GIF mode and moves clean pixel near top on >75KB HTML to beat Gmail clipping', async () => {
    const classic = await instrumentEmail({
      text: 'Classic mode check',
      baseUrl: 'https://track.example.org',
      emailId: 'em_cls',
      trackClicks: false,
      pixelMode: 'classic',
      registerLink: async () => 'lnk_x',
    });
    expect(classic.pixelUrl).toBe('https://track.example.org/p/em_cls.gif');
    expect(classic.trackedHtml).toContain('width="1" height="1"');

    const huge = `<html><body>${'<p>chunk</p>'.repeat(7000)}</body></html>`;
    const clipped = await instrumentEmail({
      html: huge,
      baseUrl: 'https://track.example.org',
      emailId: 'em_big',
      trackClicks: false,
      registerLink: async () => 'lnk_x',
    });
    expect(clipped.trackedHtml).toContain(
      '<body><img src="https://track.example.org/a/em_big.png"'
    );
  });

  it('converts plain text to clean escaped HTML with link tracking', async () => {
    let counter = 0;
    const result = await instrumentEmail({
      text: 'Hello <world>\nSee https://cal.com/alice/30min\n\nBest,\nBob',
      baseUrl: 'https://track.example.org',
      emailId: 'em_txt',
      trackClicks: true,
      registerLink: async () => `lnk_${++counter}`,
    });

    expect(result.trackedHtml).toContain('&lt;world&gt;');
    expect(result.trackedHtml).toContain(
      '<a href="https://track.example.org/c/lnk_1">https://cal.com/alice/30min</a>'
    );
    expect(result.trackedHtml).toContain(
      'https://track.example.org/a/em_txt.png'
    );
  });

  it('skips private/SSRF link targets and honors trackClicks=false', async () => {
    let called = 0;
    const result = await instrumentEmail({
      html: '<p><a href="http://127.0.0.1:8080/admin">local</a> <a href="https://example.com/ok">ok</a></p>',
      baseUrl: 'https://track.example.org',
      emailId: 'em_ssrf',
      trackClicks: false,
      registerLink: async () => `lnk_${++called}`,
    });

    expect(called).toBe(0);
    expect(result.trackedLinks).toHaveLength(0);
    expect(result.trackedHtml).toContain('http://127.0.0.1:8080/admin');
    expect(result.trackedHtml).toContain('https://example.com/ok');
    expect(result.trackedHtml).toContain('em_ssrf.png');
  });

  it('handles plain-text quotes/punctuation, data-href, &#038;, URL dedup, and >75KB fragments', async () => {
    let counter = 0;
    const plain = await instrumentEmail({
      text: 'See "https://cal.com/me/demo" or visit https://example.com/pricing.',
      baseUrl: 'https://track.example.org',
      emailId: 'em_plain',
      trackClicks: true,
      registerLink: async () => `lnk_${++counter}`,
    });
    expect(plain.trackedLinks.map((l) => l.original_url)).toEqual([
      'https://cal.com/me/demo',
      'https://example.com/pricing',
    ]);

    counter = 0;
    const html = await instrumentEmail({
      html: '<div data-href="https://example.com/keep"><a href="https://example.com/dup?a=1&#038;b=2">One</a><a href="https://example.com/dup?a=1&amp;b=2">Two</a></div>',
      baseUrl: 'https://track.example.org',
      emailId: 'em_dedup',
      trackClicks: true,
      registerLink: async () => `lnk_${++counter}`,
    });
    expect(counter).toBe(1);
    expect(html.trackedHtml).toContain('data-href="https://example.com/keep"');
    expect(html.trackedLinks[0]!.original_url).toBe('https://example.com/dup?a=1&b=2');

    const frag = `<p>${'a'.repeat(76_000)}</p>`;
    const bigFrag = await instrumentEmail({
      html: frag,
      baseUrl: 'https://track.example.org',
      emailId: 'em_frag',
      trackClicks: false,
      registerLink: async () => 'lnk_x',
    });
    expect(bigFrag.trackedHtml.startsWith('<img src="https://track.example.org/a/em_frag.png"')).toBe(true);
  });
});
