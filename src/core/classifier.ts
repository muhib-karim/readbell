import type { Classification, Confidence, DeviceType } from '../types.js';

export interface ClassifyInput {
  userAgent?: string | null;
  headers?: Record<string, string | undefined>;
  nowMs: number;
  emailCreatedAtMs: number;
  selfOpenWindowSec?: number;
  prevHumanOpenAtMs?: number | null;
}

export interface ClassifyResult {
  classification: Classification;
  confidence: Confidence;
  device: DeviceType;
  via: string;
  reason: string;
}

const SECURITY_SCANNER_RE =
  /(safelinks|atp|microsoft office|outlook-ios-android|proofpoint|barracuda|mimecast|symantec|forcepoint|ironport|messagelabs|slackbot|discordbot|twitterbot|facebookexternalhit|linkedinbot|whatsapp|telegrambot|curl\/|wget\/|python-requests|python-urllib|go-http-client|headlesschrome|phantomjs|ahrefsbot|semrushbot|googlebot|bingbot|\bbot\b|\bspider\b|\bcrawler\b|linkpreview|urlpreview|scanner|prefetch)/i;

const APPLE_MPP_EXPLICIT_RE = /(appleimageproxy|apple-mail-proxy)/i;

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

function isAppleMppHeuristic(
  ua: string,
  normHeaders: Record<string, string>
): boolean {
  const trimmed = ua.trim();
  if (!trimmed) return false;
  if (APPLE_MPP_EXPLICIT_RE.test(trimmed)) return true;

  const via = normHeaders['via'] ?? '';
  if (/apple|icloud/i.test(via)) return true;

  // Apple Mail Privacy Protection commonly uses bare "Mozilla/5.0" or minimal Apple Mail proxy UAs without WebKit/Safari/Chrome/Firefox tokens
  if (/^mozilla\/5\.0$/i.test(trimmed)) return true;

  if (
    /^mozilla\/5\.0\s*\((macintosh|iphone|ipad)/i.test(trimmed) &&
    !/(applewebkit|safari|chrome|crios|firefox|fxios|edg|thunderbird|outlook)/i.test(
      trimmed
    )
  ) {
    return true;
  }

  return false;
}

export function classifyHit(input: ClassifyInput): ClassifyResult {
  const ua = (input.userAgent ?? '').trim();
  const normHeaders = normalizeHeaders(input.headers);
  const selfOpenWindowMs = (input.selfOpenWindowSec ?? 20) * 1000;

  if (isAppleMppHeuristic(ua, normHeaders)) {
    return {
      classification: 'apple_mpp_prefetch',
      confidence: 'low',
      device: 'proxy',
      via: 'apple_mpp_proxy',
      reason: 'Matched Apple Mail Privacy Protection prefetch signature',
    };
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

  const isGmailProxy = /googleimageproxy/i.test(ua);
  const ageMs = input.nowMs - input.emailCreatedAtMs;

  if (ageMs >= 0 && ageMs < selfOpenWindowMs) {
    return {
      classification: 'self_open',
      confidence: 'low',
      device: isGmailProxy ? 'proxy' : detectClientDevice(ua),
      via: isGmailProxy ? 'gmail_image_proxy' : 'direct',
      reason: `Hit arrived within ${input.selfOpenWindowSec ?? 20}s of send (likely sender Sent folder view)`,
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

  return {
    classification: 'human_likely',
    confidence: 'high',
    device: detectClientDevice(ua),
    via: 'direct',
    reason: 'Direct client load outside self-open window',
  };
}
