import { describe, expect, it } from 'vitest';
import { instrumentEmail } from '../src/core/html.js';

describe('instrumentEmail', () => {
  it('injects tracking pixel before </body> and rewrites public http(s) links', async () => {
    let counter = 0;
    const result = await instrumentEmail({
      html: `<html><body><p>Check <a href="https://example.com/proposal?v=1&amp;ref=mail">our proposal</a>, <a href="mailto:alice@example.com">email me</a>, <a href="#top">top</a>, <a href="https://example.com/unsub">Unsubscribe</a>, and <a href="javascript:alert(1)">bad</a>.</p></body></html>`,
      baseUrl: 'https://track.example.org/',
      emailId: 'em_123',
      trackClicks: true,
      registerLink: async () => `lnk_${++counter}`,
    });

    expect(result.pixelUrl).toBe('https://track.example.org/p/em_123.gif');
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
      '<img src="https://track.example.org/p/em_123.gif"'
    );
    expect(result.trackedHtml).toContain('style="width:1px;height:1px;border:0;opacity:0;"');
    expect(result.trackedHtml).not.toContain('display:none');
    expect(result.trackedHtml.endsWith('</body></html>')).toBe(true);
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
      'https://track.example.org/p/em_txt.gif'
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
    expect(result.trackedHtml).toContain('em_ssrf.gif');
  });
});
