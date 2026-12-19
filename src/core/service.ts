import { z } from 'zod';
import type { StorageAdapter } from '../db/adapter.js';
import type {
  AccountRecord,
  AlertChannel,
  AlertTargetRecord,
  EmailRecord,
  EngagementState,
  EventRecord,
  EventType,
} from '../types.js';
import {
  generateApiKey,
  randomId,
  sha256Hex,
  validatePublicUrl,
} from './crypto.js';
import { instrumentEmail, type TrackedLinkSummary } from './html.js';

export const ALLOWED_EVENTS: readonly EventType[] = [
  'email.opened',
  'email.link_clicked',
  'email.hot_interest',
  'email.reopened_after_silence',
  'email.unopened_timeout',
];

const optionalTrimmedString = (minLen: number, maxLen: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().min(minLen).max(maxLen).optional()
  );

export const RegisterSchema = z.object({
  label: optionalTrimmedString(1, 120),
});

export const WrapEmailSchema = z
  .object({
    html: z.string().max(2_000_000).optional(),
    text: z.string().max(500_000).optional(),
    recipient_hint: z.string().trim().max(200).optional(),
    subject: z.string().trim().max(300).optional(),
    provider_hint: z.string().trim().max(80).optional(),
    track_clicks: z.boolean().optional().default(true),
    pixel_mode: z
      .enum(['clean', 'signature_badge', 'classic'])
      .optional()
      .default('clean'),
    badge_text: optionalTrimmedString(1, 60),
    privacy_mode: z.boolean().optional().default(false),
    unopened_timeout_hours: z.number().int().min(0).max(720).optional().default(72),
    self_open_window_seconds: z.number().int().min(0).max(300).optional().default(5),
  })
  .refine(
    (d) =>
      (typeof d.html === 'string' && d.html.trim().length > 0) ||
      (typeof d.text === 'string' && d.text.trim().length > 0),
    { message: 'Provide either non-empty html or text' }
  );

export const CreateAlertSchema = z.object({
  channel: z.enum(['email', 'webhook', 'telegram', 'ntfy', 'discord', 'slack']),
  destination: z.string().trim().min(1).max(1000),
  secret: optionalTrimmedString(1, 256),
  human_only: z.boolean().optional().default(true),
  cooldown_minutes: z.number().int().min(0).max(1440).optional().default(15),
  events: z
    .array(
      z.enum([
        '*',
        'email.opened',
        'email.link_clicked',
        'email.hot_interest',
        'email.reopened_after_silence',
        'email.unopened_timeout',
      ])
    )
    .optional()
    .default(['*']),
});

export class ServiceError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export async function authenticateApiKey(
  storage: StorageAdapter,
  rawKey: string | null | undefined
): Promise<AccountRecord | null> {
  if (!rawKey) return null;
  const trimmed = rawKey.trim();
  if (!trimmed.startsWith('rb_live_')) return null;
  const hash = await sha256Hex(trimmed);
  return storage.getAccountByKeyHash(hash);
}

export async function registerAccount(
  storage: StorageAdapter,
  baseUrl: string,
  input: { label?: string }
) {
  const parsed = RegisterSchema.safeParse(input);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'invalid_request',
      parsed.error.issues[0]?.message ?? 'Invalid registration payload'
    );
  }

  const apiKey = generateApiKey();
  const apiKeyHash = await sha256Hex(apiKey);
  const keyPrefix = apiKey.slice(0, 14);
  const accountId = randomId('acc', 8);
  const now = Date.now();

  await storage.createAccount({
    id: accountId,
    api_key_hash: apiKeyHash,
    key_prefix: keyPrefix,
    label: parsed.data.label ?? null,
    created_at: now,
  });

  const cleanBase = baseUrl.replace(/\/+$/, '');
  return {
    account_id: accountId,
    api_key: apiKey,
    key_prefix: keyPrefix,
    mcp_url: `${cleanBase}/mcp`,
    rest_base_url: cleanBase,
    console_url: `${cleanBase}/app`,
    created_at: new Date(now).toISOString(),
    instructions:
      'Store api_key securely. Pass it as Authorization: Bearer <api_key> for REST or MCP. Call /v1/track (or readbell_wrap_email) before sending via Gmail, Yahoo, Proton, Outlook, Composio, or SMTP with HTML enabled. Configure email/push alerts via /v1/alerts or open /app for live notifications.',
  };
}

export async function wrapEmail(
  storage: StorageAdapter,
  account: AccountRecord,
  baseUrl: string,
  rawInput: unknown,
  hosted?: {
    minimize?: boolean;
    maxLinks?: number;
    allowedClick: (destination: URL) => boolean;
  }
): Promise<{
  email_id: string;
  pixel_url: string;
  pixel_mode: string;
  tracked_html: string;
  tracked_links: TrackedLinkSummary[];
  skipped_links: number;
  unopened_timeout_hours: number;
  created_at: string;
}> {
  const parsed = WrapEmailSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'invalid_request',
      parsed.error.issues[0]?.message ?? 'Invalid wrap request'
    );
  }

  const now = Date.now();
  const emailId = randomId('em', 10);
  const scrubMetadata = Boolean(hosted?.minimize) || parsed.data.privacy_mode;

  await storage.createEmail({
    id: emailId,
    account_id: account.id,
    recipient_hint: scrubMetadata
      ? null
      : parsed.data.recipient_hint?.slice(0, 120) ?? null,
    subject: scrubMetadata ? null : parsed.data.subject?.slice(0, 140) ?? null,
    provider_hint: scrubMetadata
      ? null
      : parsed.data.provider_hint?.slice(0, 40) ?? null,
    track_clicks: parsed.data.track_clicks ? 1 : 0,
    unopened_timeout_hours: parsed.data.unopened_timeout_hours,
    created_at: now,
    first_human_open_at: null,
    last_human_open_at: null,
    human_open_count: 0,
    total_open_count: 0,
    proxy_open_count: 0,
    click_count: 0,
    human_click_count: 0,
    hot_interest_notified: 0,
    unopened_timeout_notified: 0,
    replied_at: null,
    muted: 0,
    last_alerted_at: null,
    pixel_mode: parsed.data.pixel_mode,
    self_open_window_sec: parsed.data.self_open_window_seconds,
  });

  const instrumented = await instrumentEmail({
    html: parsed.data.html,
    text: parsed.data.text,
    baseUrl,
    emailId,
    trackClicks: parsed.data.track_clicks,
    pixelMode: parsed.data.pixel_mode,
    badgeText: parsed.data.badge_text,
    allowLink: hosted?.allowedClick,
    maxLinks: hosted?.maxLinks,
    registerLink: async (targetUrl, label) => {
      const linkId = randomId('lnk', 8);
      await storage.createLink({
        id: linkId,
        email_id: emailId,
        account_id: account.id,
        target_url: targetUrl,
        label: scrubMetadata ? null : label?.slice(0, 80) ?? null,
        click_count: 0,
        created_at: now,
      });
      return linkId;
    },
  });

  return {
    email_id: emailId,
    pixel_url: instrumented.pixelUrl,
    pixel_mode: instrumented.pixelMode,
    tracked_html: instrumented.trackedHtml,
    tracked_links: instrumented.trackedLinks,
    skipped_links: instrumented.skippedLinks,
    unopened_timeout_hours: parsed.data.unopened_timeout_hours,
    created_at: new Date(now).toISOString(),
  };
}

export function computeEngagementState(
  email: EmailRecord,
  events?: EventRecord[]
): EngagementState {
  if (email.replied_at !== null) return 'replied';
  if ((email.human_click_count ?? 0) > 0) return 'clicked';
  if (email.human_open_count > 0) return 'opened_human_likely';
  if ((email.proxy_open_count ?? 0) > 0) return 'proxied_prefetch_only';
  if (email.total_open_count > 0) {
    if (events && events.length > 0) {
      const hasProxy = events.some(
        (ev) =>
          ev.classification === 'apple_mpp_prefetch' ||
          ev.classification === 'privacy_proxy_prefetch'
      );
      if (hasProxy) return 'proxied_prefetch_only';
    }
    return 'scanner_only';
  }
  return 'no_signal_yet';
}

export function signalNoteFor(
  state: EngagementState,
  imageTrackingLikelyBlocked: boolean
): string {
  if (imageTrackingLikelyBlocked) {
    return 'Recipient engaged (clicked or replied) without loading images — remote tracking pixels are blocked in their client.';
  }
  switch (state) {
    case 'replied':
      return 'Reply recorded. Follow-up timeout is cancelled.';
    case 'clicked':
      return 'Likely human link click recorded (stronger intent signal than image opens).';
    case 'opened_human_likely':
      return 'Likely human open recorded via image load. Probabilistic signal, not proof a person read every word.';
    case 'proxied_prefetch_only':
      return 'Only background privacy-proxy prefetches (such as Apple MPP or Proton) were seen; human open timing is hidden.';
    case 'scanner_only':
      return 'Only automated security scanner or self-open hits were seen so far.';
    case 'no_signal_yet':
    default:
      return 'No open or click signal recorded yet. Mail clients often block remote images by default; no signal does not mean unread.';
  }
}

export function serializeEmail(e: EmailRecord, events?: EventRecord[]) {
  const engagementState = computeEngagementState(e, events);
  const humanClickCount = e.human_click_count ?? 0;
  const proxyOpenCount = e.proxy_open_count ?? 0;
  const imageTrackingLikelyBlocked =
    e.human_open_count === 0 &&
    proxyOpenCount === 0 &&
    (e.replied_at !== null || humanClickCount > 0);
  return {
    email_id: e.id,
    recipient_hint: e.recipient_hint,
    subject: e.subject,
    provider_hint: e.provider_hint,
    track_clicks: Boolean(e.track_clicks),
    pixel_mode: e.pixel_mode ?? 'clean',
    self_open_window_sec: e.self_open_window_sec ?? 5,
    unopened_timeout_hours: e.unopened_timeout_hours,
    created_at: new Date(e.created_at).toISOString(),
    first_human_open_at: e.first_human_open_at
      ? new Date(e.first_human_open_at).toISOString()
      : null,
    last_human_open_at: e.last_human_open_at
      ? new Date(e.last_human_open_at).toISOString()
      : null,
    human_open_count: e.human_open_count,
    total_open_count: e.total_open_count,
    proxy_open_count: proxyOpenCount,
    click_count: e.click_count,
    human_click_count: humanClickCount,
    hot_interest_notified: Boolean(e.hot_interest_notified),
    unopened_timeout_notified: Boolean(e.unopened_timeout_notified),
    replied_at: e.replied_at ? new Date(e.replied_at).toISOString() : null,
    muted: Boolean(e.muted),
    last_alerted_at: e.last_alerted_at
      ? new Date(e.last_alerted_at).toISOString()
      : null,
    engagement_state: engagementState,
    image_tracking_likely_blocked: imageTrackingLikelyBlocked,
    signal_note: signalNoteFor(engagementState, imageTrackingLikelyBlocked),
  };
}

export function serializeEvent(ev: EventRecord) {
  let metadata: Record<string, unknown> | null = null;
  if (ev.metadata_json) {
    try {
      metadata = JSON.parse(ev.metadata_json) as Record<string, unknown>;
    } catch {
      metadata = null;
    }
  }
  return {
    event_id: ev.id,
    email_id: ev.email_id,
    event_type: ev.event_type,
    classification: ev.classification,
    confidence: ev.confidence,
    device: ev.device,
    link_id: ev.link_id,
    target_url: ev.target_url,
    metadata,
    created_at_ms: ev.created_at,
    created_at: new Date(ev.created_at).toISOString(),
  };
}

function maskDestination(channel: AlertChannel, destination: string): string {
  if (channel === 'telegram') {
    const trimmed = destination.trim();
    if (trimmed.startsWith('{')) return '{"bot_token":"***","chat_id":"***"}';
    const lastColon = trimmed.lastIndexOf(':');
    if (lastColon > 0) {
      return `***:${trimmed.slice(lastColon + 1)}`;
    }
    return '***';
  }
  if (channel === 'slack') {
    try {
      const u = new URL(destination);
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'services' && parts.length >= 4) {
        return `${u.origin}/${parts.slice(0, 3).join('/')}/***`;
      }
      if (parts[0] === 'services' && parts.length >= 2) {
        return `${u.origin}/services/***`;
      }
      return `${u.origin}/***`;
    } catch {
      return '***';
    }
  }
  if (channel === 'discord') {
    try {
      const u = new URL(destination);
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'api' && parts[1] === 'webhooks' && parts.length >= 4) {
        return `${u.origin}/api/webhooks/${parts[2]}/***`;
      }
      return `${u.origin}/***`;
    } catch {
      return '***';
    }
  }
  return destination;
}

export function serializeAlertTarget(t: AlertTargetRecord) {
  let events: string[] = ['*'];
  try {
    const parsed = JSON.parse(t.events_json);
    if (Array.isArray(parsed)) events = parsed.map(String);
  } catch {
    events = ['*'];
  }
  return {
    target_id: t.id,
    channel: t.channel,
    destination: maskDestination(t.channel, t.destination),
    has_secret: Boolean(t.secret),
    human_only: Boolean(t.human_only),
    events,
    enabled: Boolean(t.enabled),
    verified: Boolean(t.verified ?? 1),
    cooldown_minutes: t.cooldown_minutes ?? 15,
    consecutive_failures: t.consecutive_failures ?? 0,
    last_error: t.last_error ?? null,
    last_delivered_at: t.last_delivered_at
      ? new Date(t.last_delivered_at).toISOString()
      : null,
    created_at: new Date(t.created_at).toISOString(),
  };
}

function validateAlertDestination(
  channel: AlertChannel,
  destination: string,
  allowLocalWebhooks: boolean
): string {
  if (channel === 'email') {
    const clean = destination.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) || clean.length > 254) {
      throw new ServiceError(
        400,
        'invalid_destination',
        'Provide a valid email address'
      );
    }
    return clean;
  }

  if (channel === 'webhook' || channel === 'discord' || channel === 'slack') {
    const check = validatePublicUrl(destination, allowLocalWebhooks);
    if (!check.ok) {
      throw new ServiceError(400, 'invalid_destination', check.reason);
    }
    return check.url;
  }

  if (channel === 'ntfy') {
    if (/^https?:\/\//i.test(destination)) {
      const check = validatePublicUrl(destination, allowLocalWebhooks);
      if (!check.ok) {
        throw new ServiceError(400, 'invalid_destination', check.reason);
      }
      return check.url;
    }
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(destination)) {
      throw new ServiceError(
        400,
        'invalid_destination',
        'ntfy topic must be 1-128 alphanumeric, underscore, or hyphen characters, or a valid http(s) URL'
      );
    }
    return destination;
  }

  // telegram
  const TELEGRAM_BOT_TOKEN_RE = /^\d+:[A-Za-z0-9_-]{8,}$/;
  const TELEGRAM_CHAT_ID_RE = /^-?\d+$|^@[a-zA-Z0-9_]{5,}$/;
  const trimmed = destination.trim();
  if (trimmed.startsWith('{')) {
    let parsed: { bot_token?: string; chat_id?: string };
    try {
      parsed = JSON.parse(trimmed) as { bot_token?: string; chat_id?: string };
    } catch {
      throw new ServiceError(
        400,
        'invalid_destination',
        'Invalid Telegram JSON destination'
      );
    }
    if (
      typeof parsed.bot_token !== 'string' ||
      typeof parsed.chat_id !== 'string' ||
      !TELEGRAM_BOT_TOKEN_RE.test(parsed.bot_token.trim()) ||
      !TELEGRAM_CHAT_ID_RE.test(parsed.chat_id.trim())
    ) {
      throw new ServiceError(
        400,
        'invalid_destination',
        'Telegram JSON destination requires a valid bot_token and chat_id'
      );
    }
    return trimmed;
  }

  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon <= 0 || lastColon === trimmed.length - 1) {
    throw new ServiceError(
      400,
      'invalid_destination',
      'Telegram destination must be "<bot_token>:<chat_id>"'
    );
  }
  const botToken = trimmed.slice(0, lastColon).trim();
  const chatId = trimmed.slice(lastColon + 1).trim();
  if (!TELEGRAM_BOT_TOKEN_RE.test(botToken) || !TELEGRAM_CHAT_ID_RE.test(chatId)) {
    throw new ServiceError(
      400,
      'invalid_destination',
      'Telegram destination must contain a valid "<digits>:<token>:<chat_id>"'
    );
  }
  return `${botToken}:${chatId}`;
}

export async function addAlertTarget(
  storage: StorageAdapter,
  account: AccountRecord,
  rawInput: unknown,
  allowLocalWebhooks: boolean,
  options?: {
    verificationRequired?: boolean;
    maxTargets?: number;
    onVerificationToken?: (token: string, destination: string) => void;
  }
) {
  const parsed = CreateAlertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'invalid_request',
      parsed.error.issues[0]?.message ?? 'Invalid alert target payload'
    );
  }

  const normalizedDestination = validateAlertDestination(
    parsed.data.channel,
    parsed.data.destination,
    allowLocalWebhooks
  );

  const now = Date.now();
  const needsVerify =
    parsed.data.channel === 'email' && Boolean(options?.verificationRequired);
  let rawVerifyToken: string | null = null;
  let tokenHash: string | null = null;
  let expiresAt: number | null = null;

  if (needsVerify) {
    rawVerifyToken = randomId('vfy', 24);
    tokenHash = await sha256Hex(rawVerifyToken);
    expiresAt = now + 3600_000;
  }

  const record: AlertTargetRecord = {
    id: randomId('alrt', 8),
    account_id: account.id,
    channel: parsed.data.channel,
    destination: normalizedDestination,
    secret: parsed.data.secret ?? null,
    human_only: parsed.data.human_only ? 1 : 0,
    events_json: JSON.stringify(
      parsed.data.events.length > 0 ? parsed.data.events : ['*']
    ),
    enabled: 1,
    created_at: now,
    verified: needsVerify ? 0 : 1,
    verification_token_hash: tokenHash,
    verification_expires_at: expiresAt,
    cooldown_minutes: parsed.data.cooldown_minutes,
    consecutive_failures: 0,
    last_error: null,
    last_delivered_at: null,
  };

  await storage.createAlertTarget(record, options?.maxTargets);
  if (rawVerifyToken && options?.onVerificationToken) {
    options.onVerificationToken(rawVerifyToken, normalizedDestination);
  }
  return serializeAlertTarget(record);
}

export async function getEmailStatus(
  storage: StorageAdapter,
  account: AccountRecord,
  emailId: string
) {
  const email = await storage.getEmailById(emailId);
  if (!email || email.account_id !== account.id) {
    throw new ServiceError(404, 'not_found', `Email ${emailId} not found`);
  }
  const [links, events] = await Promise.all([
    storage.listLinksByEmail(email.id),
    storage.listEvents({ accountId: account.id, emailId: email.id, limit: 100 }),
  ]);
  return {
    ...serializeEmail(email, events),
    links: links.map((l) => ({
      link_id: l.id,
      target_url: l.target_url,
      label: l.label,
      click_count: l.click_count,
    })),
    events: events.map(serializeEvent),
  };
}

export async function markEmailReplied(
  storage: StorageAdapter,
  account: AccountRecord,
  emailId: string
) {
  const email = await storage.getEmailById(emailId);
  if (!email || email.account_id !== account.id) {
    throw new ServiceError(404, 'not_found', `Email ${emailId} not found`);
  }
  const now = Date.now();
  await storage.updateEmailStats(email.id, { replied_at: now });
  return {
    email_id: email.id,
    replied_at: new Date(now).toISOString(),
    unopened_timeout_cancelled: true,
  };
}

export async function muteEmail(
  storage: StorageAdapter,
  account: AccountRecord,
  emailId: string,
  muted: boolean
) {
  const email = await storage.getEmailById(emailId);
  if (!email || email.account_id !== account.id) {
    throw new ServiceError(404, 'not_found', `Email ${emailId} not found`);
  }
  await storage.updateEmailStats(email.id, { muted: muted ? 1 : 0 });
  return {
    email_id: email.id,
    muted,
  };
}
