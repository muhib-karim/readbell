import type { Classification, Confidence, DeviceType } from '../types.js';

export const DEFAULT_SELF_OPEN_WINDOW_MS = 5_000;

export interface ClassifyInput {
  userAgent?: string | null;
  headers?: Record<string, string | undefined>;
  nowMs: number;
  emailCreatedAtMs: number;
  selfOpenWindowSec?: number;
  selfOpenWindowMs?: number;
  prevHumanOpenAtMs?: number | null;
  kind?: 'open' | 'click';
  method?: string;
  ip?: string | null;
  recentDistinctLinksSameIp?: number;
}

export interface ClassifyResult {
  classification: Classification;
  confidence: Confidence;
  device: DeviceType;
  via: string;
  reason: string;
}

const SECURITY_SCANNER_RE =
  /(safelinks|\batp\b|microsoft\s+office\s+protocol\s+discovery|ms-office;\s*msoffice|microsoftpreview|proofpoint|urldefense|barracuda|mimecast|symantec|forcepoint|ironport|messagelabs|slackbot|slack-imgproxy|discordbot|twitterbot|facebookexternalhit|facebookcatalog|linkedinbot|whatsapp|telegrambot|yahoo:linkexpander|applebot|bingpreview|curl\/|wget\/|python-requests|python-urllib|go-http-client|headlesschrome|phantomjs|ahrefsbot|semrushbot|googlebot|bingbot|\bbot\b|\bspider\b|\bcrawler\b|linkpreview|urlpreview|scanner|prefetch)/i;

const APPLE_MPP_EXPLICIT_RE = /(appleimageproxy|apple-mail-proxy)/i;

const APPLE_RELAY_PREFIXES = [
  '17.',
  '104.28.',
  '172.224.',
  '172.225.',
  '172.226.',
  '146.75.',
  '140.248.',
  '2a09:bac2:',
  '2a09:bac3:',
  '2606:54c0:',
  '2606:54c3:',
  '2a02:26f7:',
  '2a04:4e41:',
];

function normalizeHeaders(
  headers?: Record<string, string | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined) {
      out[k.toLowerCase()] = v;
    }
  }
  return out;
}

function detectClientDevice(ua: string): 'mobile' | 'desktop' {
  if (/iphone|ipad|ipod|android|mobile|\bios\b/i.test(ua)) {
    return 'mobile';
  }
  return 'desktop';
}

function isAppleRelayIp(ip?: string | null): boolean {
  if (!ip) return false;
  const normalized = ip.trim().toLowerCase();
  return APPLE_RELAY_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

function isMinimalAppleNonBrowserUa(trimmedUa: string): boolean {
  return (
    /^mozilla\/5\.0\s*\((macintosh|iphone|ipad)/i.test(trimmedUa) &&
    !/(applewebkit|safari|chrome|crios|firefox|fxios|edg|thunderbird|outlook)/i.test(
      trimmedUa
    )
  );
}

function isAppleMppHeuristic(
  ua: string,
  normHeaders: Record<string, string>,
  ip?: string | null
): boolean {
  const trimmed = ua.trim();
  if (!trimmed) return false;
  if (APPLE_MPP_EXPLICIT_RE.test(trimmed)) return true;

  const via = normHeaders['via'] ?? '';
  if (/apple|icloud/i.test(via)) return true;

  // Apple Mail Privacy Protection commonly uses bare "Mozilla/5.0" (often over iCloud Private Relay IPs)
  if (/^mozilla\/5\.0$/i.test(trimmed)) return true;

  // Apple Mail OS prefix without browser engine tokens
  if (isMinimalAppleNonBrowserUa(trimmed)) {
    return true;
  }

  // Apple relay IPs without a full Safari UA or without typical browser Referer/Accept-Language headers indicate MPP prefetch
  if (
    isAppleRelayIp(ip) &&
    (!/safari\//i.test(trimmed) ||
      (!normHeaders['referer'] && !normHeaders['accept-language']))
  ) {
    return true;
  }

  return false;
}

function isProtonProxy(ua: string, normHeaders: Record<string, string>): boolean {
  if (/(protonmail|proton-proxy)/i.test(ua)) return true;
  if (normHeaders['x-pm-origin'] || normHeaders['x-pm-proxy']) return true;
  return false;
}

export function classifyHit(input: ClassifyInput): ClassifyResult {
  const kind = input.kind ?? 'open';
  const method = (input.method ?? 'GET').toUpperCase();
  const ua = (input.userAgent ?? '').trim();
  const normHeaders = normalizeHeaders(input.headers);
  const selfOpenWindowMs =
    input.selfOpenWindowMs !== undefined
      ? Math.max(0, input.selfOpenWindowMs)
      : input.selfOpenWindowSec !== undefined
        ? Math.max(0, input.selfOpenWindowSec * 1000)
        : DEFAULT_SELF_OPEN_WINDOW_MS;
  const selfOpenWindowSecDisplay = Math.round(selfOpenWindowMs / 1000);
  const ageMs = input.nowMs - input.emailCreatedAtMs;

  if (method === 'HEAD' || method === 'OPTIONS') {
    return {
      classification: 'security_scanner',
      confidence: 'low',
      device: 'bot',
      via: 'scanner',
      reason: `Automated ${method} probe indicates scanner or link checker`,
    };
  }

  if (kind === 'open') {
    if (isAppleMppHeuristic(ua, normHeaders, input.ip)) {
      const relayConfirmed = isAppleRelayIp(input.ip);
      return {
        classification: 'apple_mpp_prefetch',
        confidence: 'low',
        device: 'proxy',
        via: 'apple_mpp_proxy',
        reason: relayConfirmed
          ? 'Matched Apple Mail Privacy Protection UA and iCloud relay IP signature'
          : 'Matched Apple Mail Privacy Protection prefetch signature',
      };
    }

    if (ua && isProtonProxy(ua, normHeaders)) {
      return {
        classification: 'privacy_proxy_prefetch',
        confidence: 'low',
        device: 'proxy',
        via: 'proton_privacy_proxy',
        reason: 'Matched Proton privacy proxy preload signature',
      };
    }
  }

  if (!ua || SECURITY_SCANNER_RE.test(ua)) {
    return {
      classification: 'security_scanner',
      confidence: 'low',
      device: 'bot',
      via: 'scanner',
      reason: ua
        ? 'Matched automated link or image security scanner signature'
        : 'Missing User-Agent indicates automated fetcher',
    };
  }

  if (
    kind === 'click' &&
    (/^mozilla\/5\.0$/i.test(ua) || isMinimalAppleNonBrowserUa(ua))
  ) {
    return {
      classification: 'security_scanner',
      confidence: 'low',
      device: 'bot',
      via: 'scanner',
      reason: 'Click request lacked a real browser engine signature',
    };
  }

  const secFetchUser = normHeaders['sec-fetch-user'] ?? '';
  const secFetchMode = normHeaders['sec-fetch-mode'] ?? '';
  const acceptLanguage = normHeaders['accept-language'] ?? '';

  if (kind === 'click') {
    if ((input.recentDistinctLinksSameIp ?? 0) >= 2) {
      return {
        classification: 'security_scanner',
        confidence: 'low',
        device: 'bot',
        via: 'scanner_burst',
        reason: 'Simultaneous multi-link burst from same network indicates automated scanner',
      };
    }

    if (ageMs >= 0 && ageMs < 2000 && secFetchUser !== '?1') {
      return {
        classification: 'security_scanner',
        confidence: 'low',
        device: 'bot',
        via: 'scanner_timing',
        reason: 'Click within 2s of send without browser gesture indicates security scanner',
      };
    }

    if (
      /\b(?:Chrome|Edg|Firefox)\/1\d\d\b/i.test(ua) &&
      ageMs >= 0 &&
      ageMs < 15_000 &&
      !acceptLanguage &&
      !secFetchMode &&
      !secFetchUser
    ) {
      return {
        classification: 'security_scanner',
        confidence: 'low',
        device: 'bot',
        via: 'scanner_header_mismatch',
        reason: 'Modern browser UA within 15s lacking Accept-Language and Fetch Metadata indicates headless scanner',
      };
    }

    if (ageMs >= 0 && ageMs < selfOpenWindowMs) {
      if (secFetchUser === '?1') {
        return {
          classification: 'human_likely',
          confidence: 'high',
          device: detectClientDevice(ua),
          via: secFetchMode === 'navigate' ? 'browser_navigation' : 'direct',
          reason: 'User-initiated browser navigation inside self-open window',
        };
      }
      return {
        classification: 'self_open',
        confidence: 'low',
        device: detectClientDevice(ua),
        via: 'direct',
        reason: `Click arrived within ${selfOpenWindowSecDisplay}s of send without user-gesture header (likely sender test click)`,
      };
    }

    if (secFetchUser === '?1' && secFetchMode === 'navigate') {
      return {
        classification: 'human_likely',
        confidence: 'high',
        device: detectClientDevice(ua),
        via: 'browser_navigation',
        reason: 'User-initiated browser navigation outside self-open window',
      };
    }
  }

  const isGmailProxy = /googleimageproxy/i.test(ua);
  const isYahooProxy = /yahoomailproxy/i.test(ua);
  const isFastmailProxy = /fastmailua/i.test(ua);
  const isOtherWebmailProxy = /(seznamemailproxy|ramblermail|fwdcdn\.com)/i.test(ua);

  if (kind === 'open' && ageMs >= 0 && ageMs < selfOpenWindowMs) {
    return {
      classification: 'self_open',
      confidence: 'low',
      device: isGmailProxy || isYahooProxy || isFastmailProxy ? 'proxy' : detectClientDevice(ua),
      via: isGmailProxy
        ? 'gmail_image_proxy'
        : isYahooProxy
          ? 'yahoo_mail_proxy'
          : isFastmailProxy
            ? 'fastmail_image_proxy'
            : 'direct',
      reason: `Hit arrived within ${selfOpenWindowSecDisplay}s of send (likely sender Sent folder view)`,
    };
  }

  if (isGmailProxy) {
    const isRepeatAfter60s =
      input.prevHumanOpenAtMs !== null &&
      input.prevHumanOpenAtMs !== undefined &&
      input.nowMs - input.prevHumanOpenAtMs > 60_000;

    return {
      classification: 'human_likely',
      confidence: isRepeatAfter60s ? 'high' : 'medium',
      device: 'proxy',
      via: 'gmail_image_proxy',
      reason: isRepeatAfter60s
        ? 'Repeat Gmail image proxy request more than 60s after prior open'
        : 'Gmail image proxy request outside self-open window',
    };
  }

  if (isYahooProxy) {
    return {
      classification: 'human_likely',
      confidence: 'medium',
      device: 'proxy',
      via: 'yahoo_mail_proxy',
      reason: 'Yahoo Mail image proxy request outside self-open window',
    };
  }

  if (isFastmailProxy) {
    return {
      classification: 'human_likely',
      confidence: 'medium',
      device: 'proxy',
      via: 'fastmail_image_proxy',
      reason: 'Fastmail on-demand image proxy request outside self-open window',
    };
  }

  if (isOtherWebmailProxy) {
    return {
      classification: 'human_likely',
      confidence: 'medium',
      device: 'proxy',
      via: 'webmail_proxy',
      reason: 'Webmail image proxy request outside self-open window',
    };
  }

  return {
    classification: 'human_likely',
    confidence: 'high',
    device: detectClientDevice(ua),
    via: 'direct',
    reason:
      kind === 'click'
        ? 'Direct browser click outside scanner thresholds'
        : 'Direct client load outside self-open window',
  };
}
