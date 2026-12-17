import type { AlertPayload, AlertTargetRecord, FetchLike } from '../types.js';
import { hmacSha256Hex } from './crypto.js';

function formatSummaryText(payload: AlertPayload): string {
  const subject = payload.subject ? `"${payload.subject}"` : `email ${payload.email_id}`;
  const recipient = payload.recipient_hint ? ` (${payload.recipient_hint})` : '';

  switch (payload.event) {
    case 'email.opened':
      return `Readbell: ${subject}${recipient} opened [${payload.confidence} confidence, ${payload.device}, open #${payload.human_open_count}]`;
    case 'email.link_clicked':
      return `Readbell: Link clicked in ${subject}${recipient} -> ${payload.target_url ?? ''}`;
    case 'email.hot_interest':
      return `Readbell Hot Interest: ${subject}${recipient} triggered high intent (${payload.human_open_count} opens, ${payload.click_count} clicks)`;
    case 'email.reopened_after_silence':
      return `Readbell Re-opened: ${subject}${recipient} was re-opened after 24h+ of silence`;
    case 'email.unopened_timeout':
      return `Readbell Follow-up Due: ${subject}${recipient} is still unopened and unanswered`;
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
  return {
    botToken: trimmed.slice(0, lastColon),
    chatId: trimmed.slice(lastColon + 1),
  };
}

export async function dispatchAlert(
  target: AlertTargetRecord,
  payload: AlertPayload,
  fetcher: FetchLike = fetch
): Promise<{ ok: boolean; status?: number; error?: string }> {
  if (!target.enabled) return { ok: false, error: 'target disabled' };

  const subscribed = parseSubscribedEvents(target.events_json);
  if (
    subscribed.length > 0 &&
    !subscribed.includes('*') &&
    !subscribed.includes(payload.event)
  ) {
    return { ok: false, error: 'event not subscribed' };
  }

  if (target.human_only && payload.classification !== 'human_likely') {
    return { ok: false, error: 'filtered non-human classification' };
  }

  try {
    if (target.channel === 'webhook') {
      const body = JSON.stringify(payload);
      const timestamp = String(Math.floor(Date.now() / 1000));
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
        headers,
        body,
      });
      return { ok: res.ok, status: res.status };
    }

    const summary = formatSummaryText(payload);

    if (target.channel === 'telegram') {
      const { botToken, chatId } = parseTelegramDestination(target.destination);
      const res = await fetcher(
        `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
        {
          method: 'POST',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: summary,
            disable_web_page_preview: true,
          }),
        }
      );
      return { ok: res.ok, status: res.status };
    }

    if (target.channel === 'ntfy') {
      const url = target.destination.startsWith('http')
        ? target.destination
        : `https://ntfy.sh/${encodeURIComponent(target.destination)}`;
      const res = await fetcher(url, {
        method: 'POST',
        redirect: 'error',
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
      return { ok: res.ok, status: res.status };
    }

    if (target.channel === 'discord') {
      const res = await fetcher(target.destination, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: summary }),
      });
      return { ok: res.ok, status: res.status };
    }

    if (target.channel === 'slack') {
      const res = await fetcher(target.destination, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: summary }),
      });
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
  fetcher: FetchLike = fetch
): Promise<void> {
  if (targets.length === 0) return;
  await Promise.allSettled(
    targets.map((target) => dispatchAlert(target, payload, fetcher))
  );
}
