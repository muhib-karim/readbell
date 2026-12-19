import type { AlertPayload, FetchLike } from '../types.js';

export interface OutboundEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  purpose?: 'verification';
}

export interface EmailSendResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface EmailTransport {
  readonly provider: string;
  send(msg: OutboundEmail): Promise<EmailSendResult>;
}

export interface CloudflareSendEmailBinding {
  send(message: {
    from: string | { name: string; email: string };
    to: string;
    subject: string;
    html?: string;
    text?: string;
    headers?: Record<string, string>;
  }): Promise<unknown>;
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

function parseFromAddress(from: string): string | { name: string; email: string } {
  const match = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (!match) return from.replace(/[\r\n]+/g, '').trim();
  const email = match[2]!.replace(/[\r\n]+/g, '').trim();
  const name = match[1]!.replace(/[\r\n]+/g, '').replace(/^["']|["']$/g, '').trim();
  return name ? { name, email } : email;
}

function encodeSubjectHeader(subject: string): string {
  const clean = subject.replace(/[\r\n]+/g, ' ');
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const bytes = new TextEncoder().encode(clean);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return `=?UTF-8?B?${btoa(bin)}?=`;
}

function extractAddressDomain(addr: string): string {
  const angle = addr.match(/<([^>]+)>/);
  const clean = (angle ? angle[1]! : addr).replace(/[\r\n]+/g, '').trim();
  const at = clean.lastIndexOf('@');
  if (at > 0 && at < clean.length - 1) {
    return clean.slice(at + 1).replace(/[^a-zA-Z0-9.-]/g, '') || 'readbell.local';
  }
  return 'readbell.local';
}

export function extractAddress(addr: string): string {
  const match = addr.match(/<([^>]+)>/);
  return (match ? match[1]! : addr).replace(/[\r\n]+/g, '').trim();
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildPlainMime(from: string, msg: OutboundEmail): string {
  const boundary = `rb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const domain = extractAddressDomain(from);
  const messageId = `<${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 12)}@${domain}>`;
  const lines = [
    `From: ${from.replace(/[\r\n]+/g, ' ')}`,
    `To: ${msg.to.replace(/[\r\n]+/g, ' ')}`,
    `Subject: ${encodeSubjectHeader(msg.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
  ];
  if (msg.headers) {
    for (const [k, v] of Object.entries(msg.headers)) {
      if (!/^[\r\n]+$/.test(k)) {
        lines.push(`${k.replace(/[\r\n:]+/g, '')}: ${v.replace(/[\r\n]+/g, ' ')}`);
      }
    }
  }
  lines.push(
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    msg.text.replace(/\r?\n/g, '\r\n'),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    msg.html.replace(/\r?\n/g, '\r\n'),
    '',
    `--${boundary}--`,
    ''
  );
  return lines.join('\r\n');
}

export function createCloudflareEmailTransport(options: {
  binding: CloudflareSendEmailBinding;
  from: string;
}): EmailTransport {
  return {
    provider: 'cloudflare-email-service',
    async send(msg) {
      try {
        await options.binding.send({
          from: parseFromAddress(options.from),
          to: msg.to,
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          headers: msg.headers,
        });
        return { ok: true, status: 200 };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Cloudflare Email send failed',
        };
      }
    },
  };
}

export function createResendEmailTransport(options: {
  apiKey: string;
  from: string;
  fetcher?: FetchLike;
}): EmailTransport {
  const fetcher = options.fetcher ?? fetch;
  return {
    provider: 'resend',
    async send(msg) {
      try {
        const res = await fetcher('https://api.resend.com/emails', {
          method: 'POST',
          redirect: 'error',
          signal: timeoutSignal(8000),
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: options.from,
            to: [msg.to],
            subject: msg.subject,
            html: msg.html,
            text: msg.text,
            headers: msg.headers,
          }),
        });
        await res.body?.cancel().catch(() => undefined);
        return { ok: res.ok, status: res.status };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Resend email send failed',
        };
      }
    },
  };
}

export function createPostmarkEmailTransport(options: {
  apiKey: string;
  from: string;
  fetcher?: FetchLike;
}): EmailTransport {
  const fetcher = options.fetcher ?? fetch;
  return {
    provider: 'postmark',
    async send(msg) {
      try {
        const headers = msg.headers
          ? Object.entries(msg.headers).map(([Name, Value]) => ({ Name, Value }))
          : undefined;
        const res = await fetcher('https://api.postmarkapp.com/email', {
          method: 'POST',
          redirect: 'error',
          signal: timeoutSignal(8000),
          headers: {
            'X-Postmark-Server-Token': options.apiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            From: options.from,
            To: msg.to,
            Subject: msg.subject,
            HtmlBody: msg.html,
            TextBody: msg.text,
            Headers: headers,
            MessageStream: 'outbound',
          }),
        });
        await res.body?.cancel().catch(() => undefined);
        return { ok: res.ok, status: res.status };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Postmark email send failed',
        };
      }
    },
  };
}

export function createBrevoEmailTransport(options: {
  apiKey: string;
  from: string;
  fetcher?: FetchLike;
}): EmailTransport {
  const fetcher = options.fetcher ?? fetch;
  return {
    provider: 'brevo',
    async send(msg) {
      try {
        const emailMatch = options.from.match(/<([^>]+)>/);
        const fromEmail = (emailMatch ? emailMatch[1]! : options.from)
          .replace(/[\r\n]+/g, '')
          .trim();
        const fromName = emailMatch
          ? options.from.slice(0, emailMatch.index).replace(/[\r\n]+/g, '').trim() || 'readBell'
          : 'readBell';
        const res = await fetcher('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          redirect: 'error',
          signal: timeoutSignal(8000),
          headers: {
            'api-key': options.apiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            sender: { name: fromName, email: fromEmail },
            to: [{ email: msg.to }],
            subject: msg.subject,
            htmlContent: msg.html,
            textContent: msg.text,
            headers: msg.headers,
          }),
        });
        await res.body?.cancel().catch(() => undefined);
        return { ok: res.ok, status: res.status };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Brevo email send failed',
        };
      }
    },
  };
}

export function createHttpEmailTransport(options: {
  provider?: string;
  apiKey?: string;
  from?: string;
  binding?: CloudflareSendEmailBinding;
  fetcher?: FetchLike;
}): EmailTransport | undefined {
  const from = options.from?.trim() || 'readBell Alerts <alerts@readbell.muhibkarim.me>';
  const provider = options.provider?.trim().toLowerCase();
  if (provider === 'resend' && options.apiKey) {
    return createResendEmailTransport({ apiKey: options.apiKey, from, fetcher: options.fetcher });
  }
  if (provider === 'postmark' && options.apiKey) {
    return createPostmarkEmailTransport({ apiKey: options.apiKey, from, fetcher: options.fetcher });
  }
  if (provider === 'brevo' && options.apiKey) {
    return createBrevoEmailTransport({ apiKey: options.apiKey, from, fetcher: options.fetcher });
  }
  if (options.binding) {
    return createCloudflareEmailTransport({ binding: options.binding, from });
  }
  return undefined;
}

export { buildPlainMime };

export function renderVerificationEmail(options: {
  to: string;
  verifyUrl: string;
  appName?: string;
}): OutboundEmail {
  const appName = options.appName ?? 'readBell';
  const safeUrl = escapeHtml(options.verifyUrl);
  const safeTo = escapeHtml(options.to);
  const subject = `Verify email alerts for ${appName}`;
  const text = [
    `Confirm email alerts for ${appName}`,
    '',
    `Someone requested open, click, and follow-up email notifications to ${options.to}.`,
    'Click the verification link below within 60 minutes to enable notifications:',
    options.verifyUrl,
    '',
    'If you did not request this, ignore this email — no further messages will be sent.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#FFFFFF;color:#111827;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;line-height:1.6;">
  <div style="max-width:540px;margin:0 auto;border:1px solid #E5E7EB;border-top:3px solid #C62828;border-radius:12px;padding:28px;background:#FFFFFF;">
    <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#C62828;">${escapeHtml(appName)}</p>
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#111827;">Verify your email notification target</h1>
    <p style="margin:0 0 16px;color:#4B5563;">Confirm that you want ${escapeHtml(appName)} to send open, link-click, and follow-up alerts to <strong>${safeTo}</strong>. This link expires in 60 minutes.</p>
    <p style="margin:0 0 20px;">
      <a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#C62828;color:#FFFFFF;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">Verify email alerts</a>
    </p>
    <p style="margin:0 0 12px;font-size:13px;color:#4B5563;">Or copy this link:<br><span style="word-break:break-all;color:#111827;">${safeUrl}</span></p>
    <p style="margin:0;font-size:12px;color:#6B7280;">If you did not request this alert target, ignore this message.</p>
  </div>
</body>
</html>`;

  return {
    to: options.to,
    subject,
    text,
    html,
    purpose: 'verification',
    headers: {
      'Auto-Submitted': 'auto-generated',
    },
  };
}

function eventHeading(payload: AlertPayload): { badge: string; title: string } {
  const subjectLabel = payload.subject ? `"${payload.subject}"` : `email ${payload.email_id}`;
  switch (payload.event) {
    case 'email.link_clicked':
      return { badge: 'Link Clicked', title: `Link clicked in ${subjectLabel}` };
    case 'email.hot_interest':
      return { badge: 'Hot Interest', title: `High engagement on ${subjectLabel}` };
    case 'email.reopened_after_silence':
      return { badge: 'Re-opened', title: `${subjectLabel} re-opened after silence` };
    case 'email.unopened_timeout':
      return { badge: 'Follow-up Due', title: `No open recorded yet on ${subjectLabel}` };
    case 'email.opened':
    default:
      return { badge: 'Opened', title: `${subjectLabel} opened` };
  }
}

export function renderAlertEmail(options: {
  to: string;
  payload: AlertPayload;
  appName?: string;
  consoleUrl?: string;
  muteUrl?: string;
  unsubscribeUrl?: string;
}): OutboundEmail {
  const appName = options.appName ?? 'readBell';
  const { payload } = options;
  const { badge, title } = eventHeading(payload);
  const recipient = payload.recipient_hint ? payload.recipient_hint : 'Unspecified recipient';
  const signalNote =
    payload.signal_note ??
    'Signal note: opens are probabilistic image-load indicators (some clients block pixels or use proxies), not proof a person read the message.';

  const headers: Record<string, string> = {
    'Auto-Submitted': 'auto-generated',
  };
  if (options.unsubscribeUrl) {
    headers['List-Unsubscribe'] = `<${options.unsubscribeUrl}>`;
    if (options.unsubscribeUrl.startsWith('https://')) {
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }
  }

  const textLines = [
    `[${appName}] ${title}`,
    `Recipient: ${recipient}`,
    `Classification: ${payload.classification} (${payload.confidence} confidence, ${payload.device}, via ${payload.via})`,
    `Totals: ${payload.human_open_count} likely human opens, ${payload.click_count} clicks`,
  ];
  if (payload.target_url) textLines.push(`Clicked URL: ${payload.target_url}`);
  textLines.push('', signalNote);
  if (options.consoleUrl) textLines.push(`Live Console: ${options.consoleUrl}`);
  if (options.muteUrl) textLines.push(`Mute alerts for this email: ${options.muteUrl}`);
  if (options.unsubscribeUrl) textLines.push(`Unsubscribe email alerts: ${options.unsubscribeUrl}`);

  const muteBtn = options.muteUrl
    ? `<a href="${escapeHtml(options.muteUrl)}" style="display:inline-block;padding:10px 14px;border:1px solid #D1D5DB;border-radius:8px;color:#111827;text-decoration:none;font-size:13px;font-weight:600;margin-right:8px;">Mute this email</a>`
    : '';
  const consoleBtn = options.consoleUrl
    ? `<a href="${escapeHtml(options.consoleUrl)}" style="display:inline-block;padding:10px 14px;background:#C62828;border-radius:8px;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:600;margin-right:8px;">Open live console</a>`
    : '';
  const unsubLink = options.unsubscribeUrl
    ? ` · <a href="${escapeHtml(options.unsubscribeUrl)}" style="color:#C62828;">Unsubscribe email alerts</a>`
    : '';

  const clickedRow = payload.target_url
    ? `<tr><td style="padding:6px 0;color:#4B5563;font-size:13px;">Link clicked</td><td style="padding:6px 0;color:#111827;font-size:13px;word-break:break-all;">${escapeHtml(payload.target_url)}</td></tr>`
    : '';

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#FFFFFF;color:#111827;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;line-height:1.55;">
  <div style="max-width:560px;margin:0 auto;border:1px solid #E5E7EB;border-top:3px solid #C62828;border-radius:12px;padding:24px;background:#FFFFFF;">
    <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:#C62828;text-transform:uppercase;letter-spacing:0.04em;">${escapeHtml(appName)} · ${escapeHtml(badge)}</p>
    <h1 style="margin:0 0 14px;font-size:19px;line-height:1.3;color:#111827;">${escapeHtml(title)}</h1>
    <table style="width:100%;border-collapse:collapse;margin:0 0 16px;">
      <tr><td style="padding:6px 0;color:#4B5563;font-size:13px;width:130px;">Recipient</td><td style="padding:6px 0;color:#111827;font-size:13px;">${escapeHtml(recipient)}</td></tr>
      <tr><td style="padding:6px 0;color:#4B5563;font-size:13px;">Signal</td><td style="padding:6px 0;color:#111827;font-size:13px;">${escapeHtml(payload.classification)} (${escapeHtml(payload.confidence)}, ${escapeHtml(payload.device)}, ${escapeHtml(payload.via)})</td></tr>
      <tr><td style="padding:6px 0;color:#4B5563;font-size:13px;">Engagement</td><td style="padding:6px 0;color:#111827;font-size:13px;">${payload.human_open_count} human-likely opens · ${payload.click_count} clicks</td></tr>
      ${clickedRow}
    </table>
    <p style="margin:0 0 16px;">${consoleBtn}${muteBtn}</p>
    <p style="margin:0 0 10px;padding:10px 12px;background:#F8F9FA;border-radius:8px;font-size:12px;color:#4B5563;">${escapeHtml(signalNote)}</p>
    <p style="margin:0;font-size:12px;color:#6B7280;">Email ID: ${escapeHtml(payload.email_id)}${unsubLink}</p>
  </div>
</body>
</html>`;

  return {
    to: options.to,
    subject: `[${appName}] ${title}`,
    text: textLines.join('\n'),
    html,
    headers,
  };
}
