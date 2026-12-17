import { z } from 'zod';
import type { StorageAdapter } from '../db/adapter.js';
import type {
  AccountRecord,
  AlertChannel,
  AlertTargetRecord,
  EmailRecord,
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

export const RegisterSchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
});

export const WrapEmailSchema = z
  .object({
    html: z.string().max(2_000_000).optional(),
    text: z.string().max(500_000).optional(),
    recipient_hint: z.string().trim().max(200).optional(),
    subject: z.string().trim().max(300).optional(),
    provider_hint: z.string().trim().max(80).optional(),
    track_clicks: z.boolean().optional().default(true),
    unopened_timeout_hours: z.number().int().min(0).max(720).optional().default(72),
  })
  .refine(
    (d) =>
      (typeof d.html === 'string' && d.html.trim().length > 0) ||
      (typeof d.text === 'string' && d.text.trim().length > 0),
    { message: 'Provide either non-empty html or text' }
  );

export const CreateAlertSchema = z.object({
  channel: z.enum(['webhook', 'telegram', 'ntfy', 'discord', 'slack']),
  destination: z.string().trim().min(1).max(1000),
  secret: z.string().trim().min(1).max(256).optional(),
  human_only: z.boolean().optional().default(true),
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
    created_at: new Date(now).toISOString(),
    instructions:
      'Store api_key securely. Pass it as Authorization: Bearer <api_key> for REST or api_key in MCP tool calls. Call /v1/track (or readbell_wrap_email) before sending via Gmail, Yahoo, Proton, Outlook, Composio, or SMTP with HTML enabled.',
  };
}

export async function wrapEmail(
  storage: StorageAdapter,
  account: AccountRecord,
  baseUrl: string,
  rawInput: unknown,
  hosted?: { minimize: boolean; allowedClick: (destination: URL) => boolean }
): Promise<{
  email_id: string;
  pixel_url: string;
  tracked_html: string;
  tracked_links: TrackedLinkSummary[];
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

  await storage.createEmail({
    id: emailId,
    account_id: account.id,
    recipient_hint: hosted?.minimize ? null : parsed.data.recipient_hint ?? null,
    subject: hosted?.minimize ? null : parsed.data.subject ?? null,
    provider_hint: hosted?.minimize ? null : parsed.data.provider_hint ?? null,
    track_clicks: parsed.data.track_clicks ? 1 : 0,
    unopened_timeout_hours: parsed.data.unopened_timeout_hours,
    created_at: now,
    first_human_open_at: null,
    last_human_open_at: null,
    human_open_count: 0,
    total_open_count: 0,
    click_count: 0,
    hot_interest_notified: 0,
    unopened_timeout_notified: 0,
    replied_at: null,
  });

  const instrumented = await instrumentEmail({
    html: parsed.data.html,
    text: parsed.data.text,
    baseUrl,
    emailId,
    trackClicks: parsed.data.track_clicks,
    allowLink: hosted?.allowedClick,
    maxLinks: hosted ? 8 : undefined,
    registerLink: async (targetUrl, label) => {
      const linkId = randomId('lnk', 8);
      await storage.createLink({
        id: linkId,
        email_id: emailId,
        account_id: account.id,
        target_url: targetUrl,
        label: hosted?.minimize ? null : label,
        click_count: 0,
        created_at: now,
      });
      return linkId;
    },
  });

  return {
    email_id: emailId,
    pixel_url: instrumented.pixelUrl,
    tracked_html: instrumented.trackedHtml,
    tracked_links: instrumented.trackedLinks,
    unopened_timeout_hours: parsed.data.unopened_timeout_hours,
    created_at: new Date(now).toISOString(),
  };
}

export function serializeEmail(e: EmailRecord) {
  return {
    email_id: e.id,
    recipient_hint: e.recipient_hint,
    subject: e.subject,
    provider_hint: e.provider_hint,
    track_clicks: Boolean(e.track_clicks),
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
    click_count: e.click_count,
    hot_interest_notified: Boolean(e.hot_interest_notified),
    unopened_timeout_notified: Boolean(e.unopened_timeout_notified),
    replied_at: e.replied_at ? new Date(e.replied_at).toISOString() : null,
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
    created_at: new Date(t.created_at).toISOString(),
  };
}

function validateAlertDestination(
  channel: AlertChannel,
  destination: string,
  allowLocalWebhooks: boolean
): string {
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
  const trimmed = destination.trim();
  if (trimmed.startsWith('{')) {
    let parsed: { bot_token?: string; chat_id?: string };
    try {
      parsed = JSON.parse(trimmed) as { bot_token?: string; chat_id?: string };
    } catch {
      throw new ServiceError(400, 'invalid_destination', 'Invalid Telegram JSON destination');
    }
    if (!parsed.bot_token || !parsed.chat_id) {
      throw new ServiceError(
        400,
        'invalid_destination',
        'Telegram JSON destination requires bot_token and chat_id'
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
  return trimmed;
}

export async function addAlertTarget(
  storage: StorageAdapter,
  account: AccountRecord,
  rawInput: unknown,
  allowLocalWebhooks: boolean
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
  };

  await storage.createAlertTarget(record);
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
    ...serializeEmail(email),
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
