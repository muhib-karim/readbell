import type { StorageAdapter } from '../db/adapter.js';
import type {
  AlertPayload,
  AlertTargetRecord,
  EmailRecord,
  EventRecord,
  EventType,
  FetchLike,
} from '../types.js';
import {
  dispatchAlert,
  shouldDispatchToTarget,
  type DispatchAlertContext,
} from './alerts.js';
import { classifyHit } from './classifier.js';
import { randomId, sha256Hex } from './crypto.js';
import type { EmailTransport } from './email-transport.js';

const SILENCE_REOPEN_MS = 24 * 60 * 60 * 1000;
const HOT_INTEREST_WINDOW_MS = 30 * 60 * 1000;
const CLICK_BURST_WINDOW_MS = 15 * 1000;

export interface HitContext {
  userAgent?: string | null;
  headers?: Record<string, string | undefined>;
  ip?: string | null;
  method?: string;
  nowMs?: number;
  selfOpenWindowSec?: number;
}

export interface TriggerDispatchOptions {
  fetcher?: FetchLike;
  emailTransport?: EmailTransport;
  actionSecret?: string;
  baseUrl?: string;
}

function toDispatchContext(
  fetcherOrOptions: FetchLike | TriggerDispatchOptions,
  nowMs: number
): DispatchAlertContext {
  if (typeof fetcherOrOptions === 'function') {
    return { fetcher: fetcherOrOptions, nowMs };
  }
  return {
    fetcher: fetcherOrOptions.fetcher ?? fetch,
    emailTransport: fetcherOrOptions.emailTransport,
    actionSecret: fetcherOrOptions.actionSecret,
    baseUrl: fetcherOrOptions.baseUrl,
    nowMs,
  };
}

function buildAlertPayload(
  email: EmailRecord,
  event: EventRecord,
  via: string,
  reason: string,
  counts: {
    human_open_count: number;
    total_open_count: number;
    click_count: number;
  }
): AlertPayload {
  return {
    event: event.event_type,
    event_id: event.id,
    email_id: email.id,
    account_id: email.account_id,
    occurred_at: new Date(event.created_at).toISOString(),
    classification: event.classification,
    confidence: event.confidence,
    device: event.device,
    via,
    reason,
    recipient_hint: email.recipient_hint,
    subject: email.subject,
    provider_hint: email.provider_hint,
    human_open_count: counts.human_open_count,
    total_open_count: counts.total_open_count,
    click_count: counts.click_count,
    target_url: event.target_url,
  };
}

function eventSpecificReason(
  event: EventRecord,
  fallbackReason: string
): string {
  if (event.metadata_json) {
    try {
      const meta = JSON.parse(event.metadata_json) as { reason?: unknown };
      if (typeof meta.reason === 'string' && meta.reason.length > 0) {
        return meta.reason;
      }
    } catch {
      /* Ignore malformed metadata JSON. */
    }
  }
  return fallbackReason;
}

async function dispatchTargetsWithControls(
  storage: StorageAdapter,
  email: EmailRecord,
  targets: AlertTargetRecord[],
  payload: AlertPayload,
  nowMs: number,
  dispatchCtx: DispatchAlertContext
): Promise<boolean> {
  if (email.muted || targets.length === 0) return false;

  let anyDispatched = false;
  const deliveries = targets.map(async (target) => {
    const check = shouldDispatchToTarget(target, payload);
    if (!check.ok) return;

    if (
      payload.event === 'email.opened' &&
      target.last_delivered_at !== null &&
      target.cooldown_minutes > 0 &&
      nowMs - target.last_delivered_at < target.cooldown_minutes * 60_000
    ) {
      return;
    }

    const res = await dispatchAlert(target, payload, dispatchCtx);
    // Quotas and provider throttling are temporary, not broken targets.
    if (res.skipped || (target.channel === 'email' && res.status === 429)) return;

    if (res.ok) {
      anyDispatched = true;
      target.consecutive_failures = 0;
      target.last_error = null;
      target.last_delivered_at = nowMs;
      await storage
        .updateAlertTargetHealth(target.id, {
          consecutive_failures: 0,
          last_error: null,
          last_delivered_at: nowMs,
        })
        .catch(() => undefined);
    } else {
      const nextFailures = target.consecutive_failures + 1;
      const hardAuthFailure =
        (target.channel === 'discord' || target.channel === 'slack') &&
        (res.status === 401 || res.status === 403 || res.status === 404);
      const shouldDisable = hardAuthFailure || nextFailures >= 5;
      const errText = (
        res.error ?? (res.status ? `HTTP ${res.status}` : 'delivery failed')
      ).slice(0, 240);
      target.consecutive_failures = nextFailures;
      if (shouldDisable) target.enabled = 0;
      target.last_error = errText;
      await storage
        .updateAlertTargetHealth(target.id, {
          consecutive_failures: nextFailures,
          enabled: shouldDisable ? 0 : undefined,
          last_error: errText,
        })
        .catch(() => undefined);
    }
  });

  await Promise.allSettled(deliveries);
  return anyDispatched;
}

export async function recordOpenAndEvaluateTriggers(
  storage: StorageAdapter,
  emailId: string,
  ctx: HitContext,
  fetcherOrOptions: FetchLike | TriggerDispatchOptions = fetch
): Promise<EventRecord[]> {
  const email = await storage.getEmailById(emailId);
  if (!email) return [];

  const nowMs = ctx.nowMs ?? Date.now();
  const ipHash = ctx.ip ? await sha256Hex(ctx.ip) : null;
  const classified = classifyHit({
    kind: 'open',
    method: ctx.method,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    headers: ctx.headers,
    nowMs,
    emailCreatedAtMs: email.created_at,
    selfOpenWindowMs:
      ctx.selfOpenWindowSec !== undefined
        ? ctx.selfOpenWindowSec * 1000
        : (email.self_open_window_sec ?? 5) * 1000,
    prevHumanOpenAtMs: email.last_human_open_at,
  });

  const isHuman = classified.classification === 'human_likely';
  const isProxyPrefetch =
    classified.classification === 'apple_mpp_prefetch' ||
    classified.classification === 'privacy_proxy_prefetch';
  const prevLastHumanOpenAt = email.last_human_open_at;

  const updatedEmail =
    (await storage.recordEmailOpenCounters(email.id, {
      isHuman,
      isProxyPrefetch,
      nowMs,
    })) ?? email;

  const baseEvent: EventRecord = {
    id: randomId('evt'),
    email_id: email.id,
    account_id: email.account_id,
    event_type: 'email.opened',
    classification: classified.classification,
    confidence: classified.confidence,
    device: classified.device,
    user_agent: ctx.userAgent ?? null,
    ip_hash: ipHash,
    link_id: null,
    target_url: null,
    metadata_json: JSON.stringify({
      via: classified.via,
      reason: classified.reason,
    }),
    created_at: nowMs,
  };

  await storage.createEvent(baseEvent);

  const createdEvents: EventRecord[] = [baseEvent];

  if (isHuman) {
    if (
      prevLastHumanOpenAt !== null &&
      nowMs - prevLastHumanOpenAt >= SILENCE_REOPEN_MS
    ) {
      const silenceMs = nowMs - prevLastHumanOpenAt;
      const silenceHours = Math.floor(silenceMs / 3_600_000);
      const reopenedEvent: EventRecord = {
        id: randomId('evt'),
        email_id: email.id,
        account_id: email.account_id,
        event_type: 'email.reopened_after_silence',
        classification: classified.classification,
        confidence: classified.confidence,
        device: classified.device,
        user_agent: ctx.userAgent ?? null,
        ip_hash: ipHash,
        link_id: null,
        target_url: null,
        metadata_json: JSON.stringify({
          via: classified.via,
          silence_ms: silenceMs,
          reason: `Recipient re-opened email after ${silenceHours}h of silence`,
        }),
        created_at: nowMs,
      };
      createdEvents.push(reopenedEvent);
      await storage.createEvent(reopenedEvent);
    }

    if (!email.hot_interest_notified) {
      const recentHumanOpens = await storage.countRecentHumanOpens(
        email.id,
        nowMs - HOT_INTEREST_WINDOW_MS
      );
      if (recentHumanOpens >= 3 && (await storage.claimHotInterest(email.id))) {
        const hotEvent: EventRecord = {
          id: randomId('evt'),
          email_id: email.id,
          account_id: email.account_id,
          event_type: 'email.hot_interest',
          classification: classified.classification,
          confidence: classified.confidence,
          device: classified.device,
          user_agent: ctx.userAgent ?? null,
          ip_hash: ipHash,
          link_id: null,
          target_url: null,
          metadata_json: JSON.stringify({
            via: classified.via,
            recent_opens_30m: recentHumanOpens,
            reason: `High engagement: ${recentHumanOpens} likely human opens within 30 minutes`,
          }),
          created_at: nowMs,
        };
        createdEvents.push(hotEvent);
        await storage.createEvent(hotEvent);
      }
    }
  }

  const targets = await storage.listAlertTargets(email.account_id);
  const dispatchCtx = toDispatchContext(fetcherOrOptions, nowMs);
  let alerted = false;
  for (const ev of createdEvents) {
    const payload = buildAlertPayload(
      updatedEmail,
      ev,
      classified.via,
      eventSpecificReason(ev, classified.reason),
      {
        human_open_count: updatedEmail.human_open_count,
        total_open_count: updatedEmail.total_open_count,
        click_count: updatedEmail.human_click_count ?? 0,
      }
    );
    const didDispatch = await dispatchTargetsWithControls(
      storage,
      updatedEmail,
      targets,
      payload,
      nowMs,
      dispatchCtx
    );
    if (didDispatch) alerted = true;
  }

  if (alerted) {
    await storage.updateEmailStats(email.id, { last_alerted_at: nowMs });
  }

  return createdEvents;
}

export async function recordClickAndEvaluateTriggers(
  storage: StorageAdapter,
  linkId: string,
  ctx: HitContext,
  fetcherOrOptions: FetchLike | TriggerDispatchOptions = fetch
): Promise<{ targetUrl: string; events: EventRecord[] } | null> {
  const link = await storage.getLinkById(linkId);
  if (!link) return null;

  const email = await storage.getEmailById(link.email_id);
  if (!email) return null;

  const nowMs = ctx.nowMs ?? Date.now();
  const ipHash = ctx.ip ? await sha256Hex(ctx.ip) : null;
  const recentDistinctLinksSameIp = ipHash
    ? await storage.countRecentDistinctClickedLinksByIp(
        email.id,
        ipHash,
        nowMs - CLICK_BURST_WINDOW_MS
      )
    : 0;

  const classified = classifyHit({
    kind: 'click',
    method: ctx.method,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    headers: ctx.headers,
    nowMs,
    emailCreatedAtMs: email.created_at,
    selfOpenWindowMs:
      ctx.selfOpenWindowSec !== undefined
        ? ctx.selfOpenWindowSec * 1000
        : (email.self_open_window_sec ?? 5) * 1000,
    prevHumanOpenAtMs: email.last_human_open_at,
    recentDistinctLinksSameIp,
  });

  const isHuman = classified.classification === 'human_likely';
  const method = (ctx.method ?? 'GET').toUpperCase();
  if (method !== 'HEAD' && classified.classification !== 'security_scanner') {
    await storage.incrementLinkClickCount(link.id);
  }

  const updatedEmail =
    (await storage.recordEmailClickCounters(email.id, { isHuman })) ?? email;

  const clickEvent: EventRecord = {
    id: randomId('evt'),
    email_id: email.id,
    account_id: email.account_id,
    event_type: 'email.link_clicked',
    classification: classified.classification,
    confidence: classified.confidence,
    device: classified.device,
    user_agent: ctx.userAgent ?? null,
    ip_hash: ipHash,
    link_id: link.id,
    target_url: link.target_url,
    metadata_json: JSON.stringify({
      via: classified.via,
      reason: classified.reason,
      label: link.label,
    }),
    created_at: nowMs,
  };

  await storage.createEvent(clickEvent);
  const createdEvents: EventRecord[] = [clickEvent];

  if (isHuman && !email.hot_interest_notified && (await storage.claimHotInterest(email.id))) {
    const hotEvent: EventRecord = {
      id: randomId('evt'),
      email_id: email.id,
      account_id: email.account_id,
      event_type: 'email.hot_interest',
      classification: classified.classification,
      confidence: classified.confidence,
      device: classified.device,
      user_agent: ctx.userAgent ?? null,
      ip_hash: ipHash,
      link_id: link.id,
      target_url: link.target_url,
      metadata_json: JSON.stringify({
        via: classified.via,
        reason: 'Recipient clicked a tracked link',
      }),
      created_at: nowMs,
    };
    createdEvents.push(hotEvent);
    await storage.createEvent(hotEvent);
  }

  const targets = await storage.listAlertTargets(email.account_id);
  const dispatchCtx = toDispatchContext(fetcherOrOptions, nowMs);
  let alerted = false;
  for (const ev of createdEvents) {
    const payload = buildAlertPayload(
      updatedEmail,
      ev,
      classified.via,
      eventSpecificReason(ev, classified.reason),
      {
        human_open_count: updatedEmail.human_open_count,
        total_open_count: updatedEmail.total_open_count,
        click_count: updatedEmail.human_click_count ?? 0,
      }
    );
    const didDispatch = await dispatchTargetsWithControls(
      storage,
      updatedEmail,
      targets,
      payload,
      nowMs,
      dispatchCtx
    );
    if (didDispatch) alerted = true;
  }

  if (alerted) {
    await storage.updateEmailStats(email.id, { last_alerted_at: nowMs });
  }

  return { targetUrl: link.target_url, events: createdEvents };
}

export async function processUnopenedTimeouts(
  storage: StorageAdapter,
  nowMs = Date.now(),
  fetcherOrOptions: FetchLike | TriggerDispatchOptions = fetch,
  accountIdFilter?: string
): Promise<{ processed: number; email_ids: string[] }> {
  const due = await storage.findDueUnopenedEmails(nowMs, 200);
  const filtered = accountIdFilter
    ? due.filter((e) => e.account_id === accountIdFilter)
    : due;

  const processedIds: string[] = [];
  const dispatchCtx = toDispatchContext(fetcherOrOptions, nowMs);

  for (const email of filtered) {
    const claimed = await storage.claimUnopenedTimeout(email.id);
    if (!claimed) continue;

    const timeoutEvent: EventRecord = {
      id: randomId('evt'),
      email_id: email.id,
      account_id: email.account_id,
      event_type: 'email.unopened_timeout',
      classification: 'human_likely',
      confidence: 'high',
      device: 'desktop',
      user_agent: null,
      ip_hash: null,
      link_id: null,
      target_url: null,
      metadata_json: JSON.stringify({
        unopened_timeout_hours: email.unopened_timeout_hours,
        reason: `No human open, click, or reply after ${email.unopened_timeout_hours}h`,
      }),
      created_at: nowMs,
    };

    await storage.createEvent(timeoutEvent);

    const targets = await storage.listAlertTargets(email.account_id);
    const payload: AlertPayload = {
      event: 'email.unopened_timeout' as EventType,
      event_id: timeoutEvent.id,
      email_id: email.id,
      account_id: email.account_id,
      occurred_at: new Date(nowMs).toISOString(),
      classification: 'human_likely',
      confidence: 'high',
      device: 'desktop',
      via: 'scheduler',
      reason: `No open, click, or reply recorded after ${email.unopened_timeout_hours}h`,
      recipient_hint: email.recipient_hint,
      subject: email.subject,
      provider_hint: email.provider_hint,
      human_open_count: email.human_open_count,
      total_open_count: email.total_open_count,
      click_count: email.human_click_count ?? 0,
      target_url: null,
    };

    await dispatchTargetsWithControls(
      storage,
      email,
      targets,
      payload,
      nowMs,
      dispatchCtx
    );
    processedIds.push(email.id);
  }

  return {
    processed: processedIds.length,
    email_ids: processedIds,
  };
}
