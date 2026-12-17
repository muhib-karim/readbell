import { describe, expect, it } from 'vitest';
import { classifyHit } from '../src/core/classifier.js';

describe('classifyHit', () => {
  const createdAt = 1_700_000_000_000;

  it('flags Apple Mail Privacy Protection generic Mozilla/5.0 UAs', () => {
    const res = classifyHit({
      userAgent: 'Mozilla/5.0',
      nowMs: createdAt + 120_000,
      emailCreatedAtMs: createdAt,
    });
    expect(res.classification).toBe('apple_mpp_prefetch');
    expect(res.confidence).toBe('low');
    expect(res.device).toBe('proxy');
  });

  it('flags AppleImageProxy and iCloud Via headers as apple_mpp_prefetch', () => {
    const res = classifyHit({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      headers: { via: '1.1 icloud-mail-proxy' },
      nowMs: createdAt + 60_000,
      emailCreatedAtMs: createdAt,
    });
    expect(res.classification).toBe('apple_mpp_prefetch');
    expect(res.device).toBe('proxy');
  });

  it('flags corporate security scanners and bots', () => {
    const scanners = [
      'Mozilla/5.0 (Windows NT 10.0) Microsoft Office SafeLinks',
      'Proofpoint URL Defense Scanner/1.0',
      'Barracuda Sentinel Link Scanner',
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
  });

  it('treats Outlook mobile as a mail client, while Safe Links still matches scanners', () => {
    const input = {nowMs:createdAt + 120_000,emailCreatedAtMs:createdAt};
    expect(classifyHit({...input,userAgent:'Outlook-iOS-Android/1.0'})).toMatchObject({classification:'human_likely',device:'mobile'});
    expect(classifyHit({...input,userAgent:'Outlook-iOS-Android SafeLinks'}).classification).toBe('security_scanner');
  });

  it('flags opens within the 20s self-open grace window as self_open', () => {
    const res = classifyHit({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      nowMs: createdAt + 5_000,
      emailCreatedAtMs: createdAt,
    });
    expect(res.classification).toBe('self_open');
    expect(res.confidence).toBe('low');
    expect(res.device).toBe('desktop');
  });

  it('upgrades GoogleImageProxy confidence on repeat opens > 60s later', () => {
    const ua =
      'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)';

    const first = classifyHit({
      userAgent: ua,
      nowMs: createdAt + 60_000,
      emailCreatedAtMs: createdAt,
      prevHumanOpenAtMs: null,
    });
    expect(first.classification).toBe('human_likely');
    expect(first.confidence).toBe('medium');
    expect(first.device).toBe('proxy');
    expect(first.via).toBe('gmail_image_proxy');

    const repeat = classifyHit({
      userAgent: ua,
      nowMs: createdAt + 180_000,
      emailCreatedAtMs: createdAt,
      prevHumanOpenAtMs: createdAt + 60_000,
    });
    expect(repeat.classification).toBe('human_likely');
    expect(repeat.confidence).toBe('high');
    expect(repeat.device).toBe('proxy');
  });

  it('classifies real desktop and mobile opens with high confidence', () => {
    const desktop = classifyHit({
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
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
