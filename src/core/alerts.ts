import type { AlertPayload, AlertTargetRecord, FetchLike } from '../types.js';
import { hmacSha256Hex, signActionToken } from './crypto.js';
import { renderAlertEmail, type EmailTransport } from './email-transport.js';

export interface DispatchAlertContext {
  fetcher?: FetchLike;
  emailTransport?: EmailTransport;
  actionSecret?: string;
  baseUrl?: string;
  nowMs?: number;
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1))}…`;
}

function escapeSlackMrkdwn(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('*', '∗');
}

function formatSlackTargetUrl(rawUrl: string): string {
  const safe = rawUrl.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  if (/^https?:\/\/[^\s<>]+$/i.test(rawUrl)) {
    return `<${safe}>`;
  }
  return escapeSlackMrkdwn(rawUrl);
}

function formatSlackSummary(payload: AlertPayload): string {
  const subject = payload.subject
    ? `"${escapeSlackMrkdwn(payload.subject)}"`
    : `email ${escapeSlackMrkdwn(payload.email_id)}`;
  const recipient = payload.recipient_hint
    ? ` (${escapeSlackMrkdwn(payload.recipient_hint)})`
    : '';

  switch (payload.event) {
    case 'email.opened':
      return `readBell: ${subject}${recipient} opened [${escapeSlackMrkdwn(payload.confidence)} confidence, ${escapeSlackMrkdwn(payload.device)}, open #${payload.human_open_count}]`;
    case 'email.link_clicked':
      return `readBell: Link clicked in ${subject}${recipient}${payload.target_url ? ` -> ${formatSlackTargetUrl(payload.target_url)}` : ''}`;
    case 'email.hot_interest':
      return `readBell Hot Interest: ${subject}${recipient} triggered high intent (${payload.human_open_count} opens, ${payload.click_count} clicks)`;
    case 'email.reopened_after_silence':
      return `readBell Re-opened: ${subject}${recipient} was re-opened after 24h+ of silence`;
    case 'email.unopened_timeout':
      return `readBell Follow-up Due: ${subject}${recipient} has no open or reply recorded yet`;
  }
}

export function formatSummaryText(payload: AlertPayload): string {
  const subject = payload.subject ? `"${payload.subject}"` : `email ${payload.email_id}`;
  const recipient = payload.recipient_hint ? ` (${payload.recipient_hint})` : '';

  switch (payload.event) {
    case 'email.opened':
      return `readBell: ${subject}${recipient} opened [${payload.confidence} confidence, ${payload.device}, open #${payload.human_open_count}]`;
    case 'email.link_clicked':
      return `readBell: Link clicked in ${subject}${recipient} -> ${payload.target_url ?? ''}`;
    case 'email.hot_interest':
      return `readBell Hot Interest: ${subject}${recipient} triggered high intent (${payload.human_open_count} opens, ${payload.click_count} clicks)`;
    case 'email.reopened_after_silence':
      return `readBell Re-opened: ${subject}${recipient} was re-opened after 24h+ of silence`;
    case 'email.unopened_timeout':
      return `readBell Follow-up Due: ${subject}${recipient} has no open or reply recorded yet`;
  }
}

function parseSubscribedEvents(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseTelegramDestination(destination: string): {
  botToken: string;
  chatId: string;
} {
  const trimmed = destination.trim();
  if (trimmed.startsWith('{')) {
    const obj = JSON.parse(trimmed) as { bot_token?: string; chat_id?: string };
    if (!obj.bot_token || !obj.chat_id) {
      throw new Error('Invalid Telegram destination JSON');
    }
    return { botToken: obj.bot_token, chatId: obj.chat_id };
  }

  // Telegram bot tokens take the form "<digits>:<secret>"; split on the last colon for "<bot_token>:<chat_id>"
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon <= 0 || lastColon === trimmed.length - 1) {
    throw new Error('Telegram destination must be "<bot_token>:<chat_id>"');
  }
  const botToken = trimmed.slice(0, lastColon).trim();
  const chatId = trimmed.slice(lastColon + 1).trim();
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(botToken)) {
    throw new Error('Invalid Telegram bot token format');
  }
  return { botToken, chatId };
}

export function shouldDispatchToTarget(
  target: AlertTargetRecord,
  payload: AlertPayload
): { ok: true } | { ok: false; reason: string } {
  if (!target.enabled) return { ok: false, reason: 'target disabled' };
  if (!target.verified) return { ok: false, reason: 'target unverified' };

  const subscribed = parseSubscribedEvents(target.events_json);
  if (
    subscribed.length > 0 &&
    !subscribed.includes('*') &&
    !subscribed.includes(payload.event)
  ) {
    return { ok: false, reason: 'event not subscribed' };
  }

  if (target.human_only && payload.classification !== 'human_likely') {
    return { ok: false, reason: 'filtered non-human classification' };
  }

  return { ok: true };
}

export async function dispatchAlert(
  target: AlertTargetRecord,
  payload: AlertPayload,
  fetcherOrContext: FetchLike | DispatchAlertContext = fetch
): Promise<{ ok: boolean; status?: number; error?: string; skipped?: boolean }> {
  const ctx: DispatchAlertContext =
    typeof fetcherOrContext === 'function'
      ? { fetcher: fetcherOrContext }
      : fetcherOrContext;
  const fetcher = ctx.fetcher ?? fetch;

  const check = shouldDispatchToTarget(target, payload);
  if (!check.ok) {
    return { ok: false, error: check.reason, skipped: true };
  }

  try {
    if (target.channel === 'email') {
      if (!ctx.emailTransport) {
        return { ok: false, error: 'email transport not configured' };
      }
      const now = ctx.nowMs ?? Date.now();
      const cleanBase = ctx.baseUrl?.replace(/\/+$/, '');
      let muteUrl = payload.mute_url;
      let unsubscribeUrl = payload.unsubscribe_url;
      const actionSecret = ctx.actionSecret?.trim();
      if (cleanBase && actionSecret) {
        if (!muteUrl) {
          const muteToken = await signActionToken(actionSecret, {
            act: 'mute',
            email_id: payload.email_id,
            account_id: payload.account_id,
            exp: now + 30 * 86_400_000,
          });
          muteUrl = `${cleanBase}/v1/emails/mute?token=${encodeURIComponent(muteToken)}`;
        }
        if (!unsubscribeUrl) {
          const unsubToken = await signActionToken(actionSecret, {
            act: 'unsub',
            target_id: target.id,
            account_id: payload.account_id,
            exp: now + 90 * 86_400_000,
          });
          unsubscribeUrl = `${cleanBase}/v1/alerts/unsubscribe?token=${encodeURIComponent(unsubToken)}`;
        }
      }
      const rendered = renderAlertEmail({
        to: target.destination,
        payload,
        consoleUrl: cleanBase ? `${cleanBase}/app` : undefined,
        muteUrl,
        unsubscribeUrl,
      });
      return await ctx.emailTransport.send(rendered);
    }

    if (target.channel === 'webhook') {
      const body = JSON.stringify(payload);
      const timestamp = String(Math.floor((ctx.nowMs ?? Date.now()) / 1000));
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Readbell-Event': payload.event,
        'X-Readbell-Timestamp': timestamp,
      };
      if (target.secret) {
        const sig = await hmacSha256Hex(target.secret, `${timestamp}.${body}`);
        headers['X-Readbell-Signature'] = `sha256=${sig}`;
      }
      const res = await fetcher(target.destination, {
        method: 'POST',
        redirect: 'error',
        signal: timeoutSignal(5000),
        headers,
        body,
      });
      await res.body?.cancel().catch(() => undefined);
      return { ok: res.ok, status: res.status };
    }

    const summary = formatSummaryText(payload);

    if (target.channel === 'telegram') {
      const { botToken, chatId } = parseTelegramDestination(target.destination);
      const res = await fetcher(
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        {
          method: 'POST',
          redirect: 'error',
          signal: timeoutSignal(5000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: summary,
            disable_web_page_preview: true,
          }),
        }
      );
      await res.body?.cancel().catch(() => undefined);
      return { ok: res.ok, status: res.status };
    }

    if (target.channel === 'ntfy') {
      const url = target.destination.startsWith('http')
        ? target.destination
        : `https://ntfy.sh/${encodeURIComponent(target.destination)}`;
      const res = await fetcher(url, {
        method: 'POST',
        redirect: 'error',
        signal: timeoutSignal(5000),
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          Title: `Readbell: ${payload.event}`,
          Priority: payload.event === 'email.hot_interest' ? 'high' : 'default',
          Tags:
            payload.event === 'email.unopened_timeout'
              ? 'hourglass_flowing_sand'
              : 'bell',
        },
        body: summary,
      });
      await res.body?.cancel().catch(() => undefined);
      return { ok: res.ok, status: res.status };
    }

    if (target.channel === 'discord') {
      const res = await fetcher(target.destination, {
        method: 'POST',
        redirect: 'error',
        signal: timeoutSignal(5000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: truncateText(summary, 1900),
          allowed_mentions: { parse: [] },
          embeds: [
            {
              title: `readBell · ${payload.event}`,
              description: truncateText(summary, 4000),
              color: 0xc62828,
              fields: [
                {
                  name: 'Signal',
                  value: `${payload.classification} (${payload.confidence}, ${payload.device})`,
                  inline: true,
                },
                {
                  name: 'Counts',
                  value: `${payload.human_open_count} opens · ${payload.click_count} clicks`,
                  inline: true,
                },
              ],
            },
          ],
        }),
      });
      await res.body?.cancel().catch(() => undefined);
      return { ok: res.ok, status: res.status };
    }

    if (target.channel === 'slack') {
      const slackSummary = formatSlackSummary(payload);
      const safeReason = escapeSlackMrkdwn(payload.reason);
      const res = await fetcher(target.destination, {
        method: 'POST',
        redirect: 'error',
        signal: timeoutSignal(5000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: summary,
          blocks: [
            {
              type: 'section',
              text: { type: 'mrkdwn', text: `*${slackSummary}*` },
            },
            {
              type: 'context',
              elements: [
                {
                  type: 'mrkdwn',
                  text: `Signal: \`${escapeSlackMrkdwn(payload.classification)}\` (${escapeSlackMrkdwn(payload.confidence)}) · ${payload.human_open_count} opens · ${payload.click_count} clicks · ${safeReason}`,
                },
              ],
            },
          ],
        }),
      });
      await res.body?.cancel().catch(() => undefined);
      return { ok: res.ok, status: res.status };
    }

    return { ok: false, error: `Unsupported channel: ${target.channel}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'alert dispatch failed',
    };
  }
}

export async function dispatchAlertsForEvent(
  targets: AlertTargetRecord[],
  payload: AlertPayload,
  fetcherOrContext: FetchLike | DispatchAlertContext = fetch
): Promise<void> {
  if (targets.length === 0) return;
  await Promise.allSettled(
    targets.map((target) => dispatchAlert(target, payload, fetcherOrContext))
  );
}
