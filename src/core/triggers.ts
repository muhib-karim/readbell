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
const CLICK_BURST_WINDOW_MS = 5 * 1000;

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
      email.last_alerted_at !== null &&
      target.cooldown_minutes > 0 &&
      nowMs - email.last_alerted_at < target.cooldown_minutes * 60_000
    ) {
      return;
    }

    const res = await dispatchAlert(target, payload, dispatchCtx);
    if (res.skipped) return;
    anyDispatched = true;

    if (res.ok) {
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
    selfOpenWindowSec: ctx.selfOpenWindowSec,
    prevHumanOpenAtMs: email.last_human_open_at,
  });

  const isHuman = classified.classification === 'human_likely';
  const prevLastHumanOpenAt = email.last_human_open_at;
  const nextTotalOpenCount = email.total_open_count + 1;
  const nextHumanOpenCount = isHuman
    ? email.human_open_count + 1
    : email.human_open_count;
  const nextFirstHumanOpenAt =
    isHuman && email.first_human_open_at === null
      ? nowMs
      : email.first_human_open_at;
  const nextLastHumanOpenAt = isHuman ? nowMs : email.last_human_open_at;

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
  let hotInterestNotified = email.hot_interest_notified;

  if (isHuman) {
    if (
      prevLastHumanOpenAt !== null &&
      nowMs - prevLastHumanOpenAt >= SILENCE_REOPEN_MS
    ) {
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
          silence_ms: nowMs - prevLastHumanOpenAt,
        }),
        created_at: nowMs,
      };
      createdEvents.push(reopenedEvent);
      await storage.createEvent(reopenedEvent);
    }

    if (!hotInterestNotified) {
      const recentHumanOpens = await storage.countRecentHumanOpens(
        email.id,
        nowMs - HOT_INTEREST_WINDOW_MS
      );
      if (recentHumanOpens >= 3) {
        hotInterestNotified = 1;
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
          }),
          created_at: nowMs,
        };
        createdEvents.push(hotEvent);
        await storage.createEvent(hotEvent);
      }
    }
  }

  await storage.updateEmailStats(email.id, {
    first_human_open_at: nextFirstHumanOpenAt,
    last_human_open_at: nextLastHumanOpenAt,
    human_open_count: nextHumanOpenCount,
    total_open_count: nextTotalOpenCount,
    hot_interest_notified: hotInterestNotified,
  });

  const targets = await storage.listAlertTargets(email.account_id);
  const dispatchCtx = toDispatchContext(fetcherOrOptions, nowMs);
  let alerted = false;
  for (const ev of createdEvents) {
    const payload = buildAlertPayload(
      email,
      ev,
      classified.via,
      classified.reason,
      {
        human_open_count: nextHumanOpenCount,
        total_open_count: nextTotalOpenCount,
        click_count: email.click_count,
      }
    );
    const didDispatch = await dispatchTargetsWithControls(
      storage,
      email,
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
    selfOpenWindowSec: ctx.selfOpenWindowSec,
    prevHumanOpenAtMs: email.last_human_open_at,
    recentDistinctLinksSameIp,
  });

  const isHuman = classified.classification === 'human_likely';
  await storage.incrementLinkClickCount(link.id);

  const nextClickCount = email.click_count + 1;
  const nextHumanClickCount = isHuman
    ? email.human_click_count + 1
    : email.human_click_count;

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
  let hotInterestNotified = email.hot_interest_notified;

  if (isHuman && !hotInterestNotified) {
    hotInterestNotified = 1;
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

  await storage.updateEmailStats(email.id, {
    human_click_count: nextHumanClickCount,
    click_count: nextClickCount,
    hot_interest_notified: hotInterestNotified,
  });

  const targets = await storage.listAlertTargets(email.account_id);
  const dispatchCtx = toDispatchContext(fetcherOrOptions, nowMs);
  let alerted = false;
  for (const ev of createdEvents) {
    const payload = buildAlertPayload(
      email,
      ev,
      classified.via,
      classified.reason,
      {
        human_open_count: email.human_open_count,
        total_open_count: email.total_open_count,
        click_count: nextClickCount,
      }
    );
    const didDispatch = await dispatchTargetsWithControls(
      storage,
      email,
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
    await storage.updateEmailStats(email.id, {
      unopened_timeout_notified: 1,
    });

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
      click_count: email.click_count,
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
