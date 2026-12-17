import { validatePublicUrl } from './crypto.js';

export interface InstrumentEmailInput {
  html?: string;
  text?: string;
  baseUrl: string;
  emailId: string;
  trackClicks: boolean;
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
  trackedLinks: TrackedLinkSummary[];
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function linkifyPlainText(text: string): string {
  const escaped = escapeHtml(text);
  const withLinks = escaped.replace(
    /https?:\/\/[^\s<>"')]+/g,
    (url) => `<a href="${url}">${url}</a>`
  );
  const paragraphs = withLinks
    .split(/\r?\n\r?\n+/)
    .map((p) => `<p>${p.replace(/\r?\n/g, '<br>')}</p>`)
    .join('\n');
  return `<!doctype html><html><body><div>${paragraphs}</div></body></html>`;
}

function decodeBasicEntities(url: string): string {
  return url
    .replaceAll('&amp;', '&')
    .replaceAll('&#38;', '&')
    .replaceAll('&#x26;', '&');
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

export async function instrumentEmail(
  input: InstrumentEmailInput
): Promise<InstrumentEmailOutput> {
  const cleanBase = input.baseUrl.replace(/\/+$/, '');
  const pixelUrl = `${cleanBase}/p/${input.emailId}.gif`;

  let workingHtml =
    input.html && input.html.trim().length > 0
      ? input.html
      : linkifyPlainText(input.text ?? '');

  const trackedLinks: TrackedLinkSummary[] = [];

  if (input.trackClicks) {
    const anchorRegex =
      /<a\b([^>]*?)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>([\s\S]*?)<\/a>/gi;

    const matches: {
      full: string;
      start: number;
      end: number;
      beforeHref: string;
      quote: string;
      hrefRaw: string;
      afterHref: string;
      inner: string;
    }[] = [];

    let match: RegExpExecArray | null;
    while ((match = anchorRegex.exec(workingHtml)) !== null) {
      const hrefRaw = match[2] ?? match[3] ?? match[4] ?? '';
      const quote = match[2] !== undefined ? '"' : match[3] !== undefined ? "'" : '"';
      matches.push({
        full: match[0],
        start: match.index,
        end: match.index + match[0].length,
        beforeHref: match[1] ?? '',
        quote,
        hrefRaw,
        afterHref: match[5] ?? '',
        inner: match[6] ?? '',
      });
    }

    if (matches.length > 0) {
      let rebuilt = '';
      let cursor = 0;

      for (const m of matches) {
        rebuilt += workingHtml.slice(cursor, m.start);
        cursor = m.end;

        const decodedUrl = decodeBasicEntities(m.hrefRaw.trim());
        if (shouldSkipLink(decodedUrl, m.inner)) {
          rebuilt += m.full;
          continue;
        }

        // Link targets must always be public HTTP(S) URLs
        const urlCheck = validatePublicUrl(decodedUrl, false);
        if (!urlCheck.ok || trackedLinks.length >= (input.maxLinks ?? Infinity) || (input.allowLink && !input.allowLink(new URL(urlCheck.url)))) {
          rebuilt += m.full;
          continue;
        }

        const labelText =
          m.inner.replace(/<[^>]+>/g, '').trim().slice(0, 140) || null;
        const linkId = await input.registerLink(urlCheck.url, labelText);
        const trackedUrl = `${cleanBase}/c/${linkId}`;
        trackedLinks.push({
          id: linkId,
          original_url: urlCheck.url,
          tracked_url: trackedUrl,
          label: labelText,
        });

        rebuilt += `<a${m.beforeHref}href=${m.quote}${trackedUrl}${m.quote}${m.afterHref}>${m.inner}</a>`;
      }

      rebuilt += workingHtml.slice(cursor);
      workingHtml = rebuilt;
    }
  }

  const pixelTag = `<img src="${pixelUrl}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;border:0;opacity:0;" />`;

  if (/<\/body>/i.test(workingHtml)) {
    workingHtml = workingHtml.replace(/<\/body>/i, `${pixelTag}</body>`);
  } else {
    workingHtml = `${workingHtml}${pixelTag}`;
  }

  return {
    trackedHtml: workingHtml,
    pixelUrl,
    trackedLinks,
  };
}
