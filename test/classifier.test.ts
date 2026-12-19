import { describe, expect, it } from 'vitest';
import { classifyHit } from '../src/core/classifier.js';

describe('classifyHit', () => {
  const createdAt = 1_700_000_000_000;
  const chromeUa =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';

  it('flags Apple Mail Privacy Protection generic Mozilla/5.0 UAs on opens, and keeps Safari Private Relay human', () => {
    const mpp = classifyHit({
      kind: 'open',
      userAgent: 'Mozilla/5.0',
      ip: '104.28.12.5',
      nowMs: createdAt + 120_000,
      emailCreatedAtMs: createdAt,
    });
    expect(mpp.classification).toBe('apple_mpp_prefetch');
    expect(mpp.confidence).toBe('low');
    expect(mpp.device).toBe('proxy');

    const safariPrivateRelay = classifyHit({
      kind: 'open',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
      headers: { 'accept-language': 'en-US,en;q=0.9' },
      ip: '104.28.12.5',
      nowMs: createdAt + 120_000,
      emailCreatedAtMs: createdAt,
    });
    expect(safariPrivateRelay.classification).toBe('human_likely');
    expect(safariPrivateRelay.device).toBe('mobile');

    // WebKit UA without Accept-Language or Referer from Apple relay IP -> Apple MPP prefetch
    const webkitMpp = classifyHit({
      kind: 'open',
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
      ip: '104.28.12.5',
      nowMs: createdAt + 120_000,
      emailCreatedAtMs: createdAt,
    });
    expect(webkitMpp.classification).toBe('apple_mpp_prefetch');
  });

  it('flags AppleImageProxy and iCloud Via headers as apple_mpp_prefetch and Proton proxies as privacy_proxy_prefetch', () => {
    const res = classifyHit({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      headers: { via: '1.1 icloud-mail-proxy' },
      nowMs: createdAt + 60_000,
      emailCreatedAtMs: createdAt,
    });
    expect(res.classification).toBe('apple_mpp_prefetch');
    expect(res.device).toBe('proxy');

    const proton = classifyHit({
      kind: 'open',
      userAgent: 'Mozilla/5.0 ProtonMail-Proxy',
      nowMs: createdAt + 60_000,
      emailCreatedAtMs: createdAt,
    });
    expect(proton.classification).toBe('privacy_proxy_prefetch');
    expect(proton.via).toBe('proton_privacy_proxy');
  });

  it('flags corporate security scanners, HEAD probes, timing scanners, burst clicks, and header mismatches', () => {
    const scanners = [
      'Mozilla/5.0 (Windows NT 10.0) Microsoft Office SafeLinks',
      'Proofpoint URL Defense Scanner/1.0',
      'urldefense-scanner/2.0',
      'Barracuda Sentinel Link Scanner',
      'Mimecast TTP/1.0',
      'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
      'curl/8.5.0',
      '',
    ];

    for (const ua of scanners) {
      const res = classifyHit({
        userAgent: ua,
        nowMs: createdAt + 120_000,
        emailCreatedAtMs: createdAt,
      });
      expect(res.classification).toBe('security_scanner');
      expect(res.confidence).toBe('low');
      expect(res.device).toBe('bot');
    }

    const headProbe = classifyHit({
      kind: 'click',
      method: 'HEAD',
      userAgent: chromeUa,
      nowMs: createdAt + 120_000,
      emailCreatedAtMs: createdAt,
    });
    expect(headProbe.classification).toBe('security_scanner');

    const bareUaClick = classifyHit({
      kind: 'click',
      userAgent: 'Mozilla/5.0',
      nowMs: createdAt + 120_000,
      emailCreatedAtMs: createdAt,
    });
    expect(bareUaClick.classification).toBe('security_scanner');

    const fastScannerClick = classifyHit({
      kind: 'click',
      userAgent: chromeUa,
      nowMs: createdAt + 900,
      emailCreatedAtMs: createdAt,
    });
    expect(fastScannerClick.classification).toBe('security_scanner');
    expect(fastScannerClick.via).toBe('scanner_timing');

    const fastHumanClick = classifyHit({
      kind: 'click',
      userAgent: chromeUa,
      headers: {
        'sec-fetch-user': '?1',
        'sec-fetch-mode': 'navigate',
        'accept-language': 'en-US,en;q=0.9',
      },
      nowMs: createdAt + 900,
      emailCreatedAtMs: createdAt,
    });
    expect(fastHumanClick.classification).toBe('human_likely');

    const burstClick = classifyHit({
      kind: 'click',
      userAgent: chromeUa,
      headers: { 'accept-language': 'en-US' },
      nowMs: createdAt + 40_000,
      emailCreatedAtMs: createdAt,
      recentDistinctLinksSameIp: 3,
    });
    expect(burstClick.classification).toBe('security_scanner');
    expect(burstClick.via).toBe('scanner_burst');

    const spoofedClick = classifyHit({
      kind: 'click',
      userAgent: chromeUa,
      nowMs: createdAt + 8_000,
      emailCreatedAtMs: createdAt,
    });
    expect(spoofedClick.classification).toBe('security_scanner');
    expect(spoofedClick.via).toBe('scanner_header_mismatch');

    const realNavClick = classifyHit({
      kind: 'click',
      userAgent: chromeUa,
      headers: {
        'sec-fetch-user': '?1',
        'sec-fetch-mode': 'navigate',
        'accept-language': 'en-US',
      },
      nowMs: createdAt + 45_000,
      emailCreatedAtMs: createdAt,
    });
    expect(realNavClick.classification).toBe('human_likely');
    expect(realNavClick.via).toBe('browser_navigation');
  });

  it('treats Outlook mobile, Windows Outlook desktop, and Flatpak browsers as human, while Safe Links still matches scanners', () => {
    const input = { nowMs: createdAt + 120_000, emailCreatedAtMs: createdAt };
    expect(classifyHit({ ...input, userAgent: 'Outlook-iOS-Android/1.0' })).toMatchObject({
      classification: 'human_likely',
      device: 'mobile',
    });
    expect(
      classifyHit({
        ...input,
        userAgent:
          'Microsoft Office/16.0 (Windows NT 10.0; Microsoft Outlook 16.0.17928; Pro)',
      })
    ).toMatchObject({
      classification: 'human_likely',
      device: 'desktop',
    });
    expect(
      classifyHit({
        ...input,
        userAgent:
          'Mozilla/5.0 (X11; Linux x86_64; Flatpak) AppleWebKit/537.36 Chrome/132.0.0.0 Safari/537.36',
      }).classification
    ).toBe('human_likely');
    expect(
      classifyHit({ ...input, userAgent: 'Outlook-iOS-Android SafeLinks' }).classification
    ).toBe('security_scanner');
  });

  it('flags opens within the default 5s self-open window, allows disabling via 0, and catches 3rd burst click', () => {
    const res = classifyHit({
      userAgent: chromeUa,
      nowMs: createdAt + 3_000,
      emailCreatedAtMs: createdAt,
    });
    expect(res.classification).toBe('self_open');
    expect(res.confidence).toBe('low');
    expect(res.device).toBe('desktop');

    const disabled = classifyHit({
      userAgent: chromeUa,
      nowMs: createdAt + 1_000,
      emailCreatedAtMs: createdAt,
      selfOpenWindowMs: 0,
    });
    expect(disabled.classification).toBe('human_likely');

    const thirdBurstClick = classifyHit({
      kind: 'click',
      userAgent: chromeUa,
      headers: { 'accept-language': 'en-US' },
      nowMs: createdAt + 40_000,
      emailCreatedAtMs: createdAt,
      recentDistinctLinksSameIp: 2,
    });
    expect(thirdBurstClick.classification).toBe('security_scanner');
    expect(thirdBurstClick.via).toBe('scanner_burst');
  });

  it('recognizes Gmail, Yahoo, and Fastmail image proxies cleanly', () => {
    const ua =
      'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)';

    const first = classifyHit({
      userAgent: ua,
      nowMs: createdAt + 60_000,
      emailCreatedAtMs: createdAt,
      prevHumanOpenAtMs: null,
    });
    expect(first).toMatchObject({
      classification: 'human_likely',
      confidence: 'medium',
      device: 'proxy',
      via: 'gmail_image_proxy',
    });

    const repeat = classifyHit({
      userAgent: ua,
      nowMs: createdAt + 180_000,
      emailCreatedAtMs: createdAt,
      prevHumanOpenAtMs: createdAt + 60_000,
    });
    expect(repeat).toMatchObject({
      classification: 'human_likely',
      confidence: 'high',
      device: 'proxy',
    });

    const yahoo = classifyHit({
      userAgent: 'YahooMailProxy; https://senders.yahooinc.com/mail-proxy-servers',
      nowMs: createdAt + 60_000,
      emailCreatedAtMs: createdAt,
    });
    expect(yahoo).toMatchObject({
      classification: 'human_likely',
      device: 'proxy',
      via: 'yahoo_mail_proxy',
    });

    const fastmail = classifyHit({
      userAgent: 'Mozilla/5.0 FastmailUA/1.0',
      nowMs: createdAt + 60_000,
      emailCreatedAtMs: createdAt,
    });
    expect(fastmail).toMatchObject({
      classification: 'human_likely',
      device: 'proxy',
      via: 'fastmail_image_proxy',
    });
  });

  it('classifies real desktop and mobile opens with high confidence', () => {
    const desktop = classifyHit({
      userAgent: chromeUa,
      nowMs: createdAt + 60_000,
      emailCreatedAtMs: createdAt,
    });
    expect(desktop.classification).toBe('human_likely');
    expect(desktop.confidence).toBe('high');
    expect(desktop.device).toBe('desktop');

    const mobile = classifyHit({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      nowMs: createdAt + 60_000,
      emailCreatedAtMs: createdAt,
    });
    expect(mobile.classification).toBe('human_likely');
    expect(mobile.confidence).toBe('high');
    expect(mobile.device).toBe('mobile');
  });
});
