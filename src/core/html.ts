import type { PixelMode } from '../types.js';
import { validatePublicUrl } from './crypto.js';

export interface InstrumentEmailInput {
  html?: string;
  text?: string;
  baseUrl: string;
  emailId: string;
  trackClicks: boolean;
  pixelMode?: PixelMode;
  badgeText?: string;
  allowLink?: (destination: URL) => boolean;
  maxLinks?: number;
  registerLink: (targetUrl: string, label: string | null) => Promise<string>;
}

export interface TrackedLinkSummary {
  id: string;
  original_url: string;
  tracked_url: string;
  label: string | null;
}

export interface InstrumentEmailOutput {
  trackedHtml: string;
  pixelUrl: string;
  pixelMode: PixelMode;
  trackedLinks: TrackedLinkSummary[];
  skippedLinks: number;
}

const utf8Encoder = new TextEncoder();

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function stripTrailingUrlPunctuation(rawUrl: string): {
  url: string;
  trailing: string;
} {
  let url = rawUrl;
  let trailing = '';
  while (url.length > 0) {
    const last = url[url.length - 1]!;
    if (/[.,;:!?\]}>"']/.test(last)) {
      trailing = last + trailing;
      url = url.slice(0, -1);
    } else if (last === ')') {
      const openCount = (url.match(/\(/g) ?? []).length;
      const closeCount = (url.match(/\)/g) ?? []).length;
      if (closeCount > openCount) {
        trailing = last + trailing;
        url = url.slice(0, -1);
      } else {
        break;
      }
    } else {
      break;
    }
  }
  return { url, trailing };
}

function linkifyPlainText(text: string): string {
  const urlRegex = /https?:\/\/[^\s<>"']+/g;
  let linked = '';
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = urlRegex.exec(text)) !== null) {
    linked += escapeHtml(text.slice(cursor, match.index));
    const { url, trailing } = stripTrailingUrlPunctuation(match[0]);
    if (!url || url === 'http://' || url === 'https://') {
      linked += escapeHtml(match[0]);
    } else {
      const safeUrl = escapeHtml(url);
      linked += `<a href="${safeUrl}">${safeUrl}</a>${escapeHtml(trailing)}`;
    }
    cursor = match.index + match[0].length;
  }

  linked += escapeHtml(text.slice(cursor));
  const paragraphs = linked
    .split(/\r?\n\r?\n+/)
    .map((p) => `<p>${p.replace(/\r?\n/g, '<br>')}</p>`)
    .join('\n');
  return `<!doctype html><html><body><div>${paragraphs}</div></body></html>`;
}

function decodeBasicEntities(url: string): string {
  return url.replace(/&amp;|&#0*38;|&#x0*26;/gi, '&');
}

function shouldSkipLink(url: string, innerHtml: string): boolean {
  const trimmed = url.trim();
  const lower = trimmed.toLowerCase();
  if (
    !trimmed ||
    lower.startsWith('#') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('tel:') ||
    lower.startsWith('sms:') ||
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    return true;
  }

  const plainLabel = innerHtml.replace(/<[^>]+>/g, '').trim().toLowerCase();
  if (
    /unsubscribe|opt[-_ ]?out|manage[-_ ]?preferences|email[-_ ]?preferences/i.test(
      `${lower} ${plainLabel}`
    )
  ) {
    return true;
  }

  return false;
}

interface AttrHrefMatch {
  replaceStart: number;
  replaceEnd: number;
  rawValue: string;
  quote: string;
}

function findHrefInAttrs(attrs: string): AttrHrefMatch | null {
  let i = 0;
  const len = attrs.length;
  while (i < len) {
    while (i < len && /\s/.test(attrs[i]!)) i += 1;
    if (i >= len) break;
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrs[i]!)) i += 1;
    const name = attrs.slice(nameStart, i);
    if (!name) {
      i += 1;
      continue;
    }
    while (i < len && /\s/.test(attrs[i]!)) i += 1;
    if (attrs[i] !== '=') continue;
    i += 1;
    while (i < len && /\s/.test(attrs[i]!)) i += 1;
    if (i >= len) break;

    const ch = attrs[i]!;
    let quote = '"';
    let replaceStart = i;
    let replaceEnd = i;
    let rawValue = '';

    if (ch === '"' || ch === "'") {
      quote = ch;
      const closeIdx = attrs.indexOf(ch, i + 1);
      if (closeIdx === -1) break;
      rawValue = attrs.slice(i + 1, closeIdx);
      replaceEnd = closeIdx + 1;
      i = closeIdx + 1;
    } else {
      while (i < len && !/\s/.test(attrs[i]!)) i += 1;
      rawValue = attrs.slice(replaceStart, i);
      replaceEnd = i;
      quote = '"';
    }

    if (name.toLowerCase() === 'href') {
      return { replaceStart, replaceEnd, rawValue, quote };
    }
  }
  return null;
}

function buildPixelAssets(
  cleanBase: string,
  emailId: string,
  pixelMode: PixelMode,
  badgeText?: string
): { pixelUrl: string; tag: string } {
  if (pixelMode === 'classic') {
    const pixelUrl = `${cleanBase}/p/${emailId}.gif`;
    return {
      pixelUrl,
      tag: `<img src="${pixelUrl}" width="1" height="1" alt="" border="0" />`,
    };
  }

  if (pixelMode === 'signature_badge') {
    const pixelUrl = `${cleanBase}/a/b_${emailId}.png`;
    const label = escapeHtml(
      (badgeText ?? '').trim().slice(0, 60) || 'Tracked with readBell'
    );
    return {
      pixelUrl,
      tag: `<p style="margin:16px 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.4;color:#6B7280;"><img src="${pixelUrl}" width="16" height="16" alt="readBell" border="0" style="vertical-align:middle;border:0;margin-right:6px;" /><span>${label}</span></p>`,
    };
  }

  const pixelUrl = `${cleanBase}/a/${emailId}.png`;
  return {
    pixelUrl,
    tag: `<img src="${pixelUrl}" width="2" height="2" alt="" border="0" style="border:0;display:block;max-width:2px;max-height:2px;" />`,
  };
}

export async function instrumentEmail(
  input: InstrumentEmailInput
): Promise<InstrumentEmailOutput> {
  const cleanBase = input.baseUrl.replace(/\/+$/, '');
  const pixelMode: PixelMode = input.pixelMode ?? 'clean';

  let workingHtml =
    input.html && input.html.trim().length > 0
      ? input.html
      : linkifyPlainText(input.text ?? '');

  const trackedLinks: TrackedLinkSummary[] = [];
  let skippedLinks = 0;

  if (input.trackClicks) {
    const anchorRegex =
      /<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a>/gi;

    const matches: {
      full: string;
      start: number;
      end: number;
      attrs: string;
      inner: string;
      href: AttrHrefMatch;
    }[] = [];

    let match: RegExpExecArray | null;
    while ((match = anchorRegex.exec(workingHtml)) !== null) {
      const attrs = match[1] ?? '';
      const href = findHrefInAttrs(attrs);
      if (!href) continue;
      matches.push({
        full: match[0],
        start: match.index,
        end: match.index + match[0].length,
        attrs,
        inner: match[2] ?? '',
        href,
      });
    }

    if (matches.length > 0) {
      const urlToLinkId = new Map<string, string>();
      let rebuilt = '';
      let cursor = 0;

      for (const m of matches) {
        rebuilt += workingHtml.slice(cursor, m.start);
        cursor = m.end;

        const decodedUrl = decodeBasicEntities(m.href.rawValue.trim());
        if (shouldSkipLink(decodedUrl, m.inner)) {
          rebuilt += m.full;
          continue;
        }

        // Link targets must always be public HTTP(S) URLs
        const urlCheck = validatePublicUrl(decodedUrl, false);
        if (!urlCheck.ok) {
          skippedLinks += 1;
          rebuilt += m.full;
          continue;
        }

        const existingLinkId = urlToLinkId.get(urlCheck.url);
        let linkId: string;
        if (existingLinkId) {
          linkId = existingLinkId;
        } else {
          if (
            trackedLinks.length >= (input.maxLinks ?? Infinity) ||
            (input.allowLink && !input.allowLink(new URL(urlCheck.url)))
          ) {
            skippedLinks += 1;
            rebuilt += m.full;
            continue;
          }

          const labelText =
            m.inner.replace(/<[^>]+>/g, '').trim().slice(0, 140) || null;
          linkId = await input.registerLink(urlCheck.url, labelText);
          urlToLinkId.set(urlCheck.url, linkId);
          trackedLinks.push({
            id: linkId,
            original_url: urlCheck.url,
            tracked_url: `${cleanBase}/c/${linkId}`,
            label: labelText,
          });
        }

        const trackedUrl = `${cleanBase}/c/${linkId}`;
        const rebuiltAttrs =
          m.attrs.slice(0, m.href.replaceStart) +
          `${m.href.quote}${trackedUrl}${m.href.quote}` +
          m.attrs.slice(m.href.replaceEnd);
        rebuilt += `<a${rebuiltAttrs}>${m.inner}</a>`;
      }

      rebuilt += workingHtml.slice(cursor);
      workingHtml = rebuilt;
    }
  }

  const { pixelUrl, tag } = buildPixelAssets(
    cleanBase,
    input.emailId,
    pixelMode,
    input.badgeText
  );

  // Defend against Gmail's 102 KB message clipping by placing invisible pixels at the top
  const byteLength = utf8Encoder.encode(workingHtml).byteLength;
  if (pixelMode !== 'signature_badge' && byteLength > 75_000) {
    if (/<body\b[^>]*>/i.test(workingHtml)) {
      workingHtml = workingHtml.replace(
        /<body\b[^>]*>/i,
        (openTag) => `${openTag}${tag}`
      );
    } else {
      workingHtml = `${tag}${workingHtml}`;
    }
  } else if (/<\/body>/i.test(workingHtml)) {
    workingHtml = workingHtml.replace(/<\/body>/i, () => `${tag}</body>`);
  } else {
    workingHtml = `${workingHtml}${tag}`;
  }

  return {
    trackedHtml: workingHtml,
    pixelUrl,
    pixelMode,
    trackedLinks,
    skippedLinks,
  };
}
