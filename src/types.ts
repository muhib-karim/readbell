export type Classification =
  | 'human_likely'
  | 'apple_mpp_prefetch'
  | 'privacy_proxy_prefetch'
  | 'security_scanner'
  | 'self_open';

export type Confidence = 'high' | 'medium' | 'low';

export type DeviceType = 'desktop' | 'mobile' | 'proxy' | 'bot';

export type PixelMode = 'clean' | 'signature_badge' | 'classic';

export type EngagementState =
  | 'replied'
  | 'clicked'
  | 'opened_human_likely'
  | 'proxied_prefetch_only'
  | 'scanner_only'
  | 'no_signal_yet';

export type EventType =
  | 'email.opened'
  | 'email.link_clicked'
  | 'email.hot_interest'
  | 'email.reopened_after_silence'
  | 'email.unopened_timeout';

export type AlertChannel =
  | 'email'
  | 'webhook'
  | 'telegram'
  | 'ntfy'
  | 'discord'
  | 'slack';

export interface AccountRecord {
  id: string;
  api_key_hash: string;
  key_prefix: string;
  label: string | null;
  created_at: number;
}

export interface EmailRecord {
  id: string;
  account_id: string;
  recipient_hint: string | null;
  subject: string | null;
  provider_hint: string | null;
  track_clicks: number;
  unopened_timeout_hours: number;
  created_at: number;
  first_human_open_at: number | null;
  last_human_open_at: number | null;
  human_open_count: number;
  total_open_count: number;
  proxy_open_count: number;
  click_count: number;
  human_click_count: number;
  hot_interest_notified: number;
  unopened_timeout_notified: number;
  replied_at: number | null;
  muted: number;
  last_alerted_at: number | null;
  pixel_mode: PixelMode;
  self_open_window_sec: number;
}

export interface LinkRecord {
  id: string;
  email_id: string;
  account_id: string;
  target_url: string;
  label: string | null;
  click_count: number;
  created_at: number;
}

export interface EventRecord {
  id: string;
  email_id: string;
  account_id: string;
  event_type: EventType;
  classification: Classification;
  confidence: Confidence;
  device: DeviceType;
  user_agent: string | null;
  ip_hash: string | null;
  link_id: string | null;
  target_url: string | null;
  metadata_json: string | null;
  created_at: number;
}

export interface AlertTargetRecord {
  id: string;
  account_id: string;
  channel: AlertChannel;
  destination: string;
  secret: string | null;
  human_only: number;
  events_json: string;
  enabled: number;
  created_at: number;
  verified: number;
  verification_token_hash: string | null;
  verification_expires_at: number | null;
  cooldown_minutes: number;
  consecutive_failures: number;
  last_error: string | null;
  last_delivered_at: number | null;
}

export interface AlertPayload {
  event: EventType;
  event_id: string;
  email_id: string;
  account_id: string;
  occurred_at: string;
  classification: Classification;
  confidence: Confidence;
  device: DeviceType;
  via: string;
  reason: string;
  recipient_hint: string | null;
  subject: string | null;
  provider_hint: string | null;
  human_open_count: number;
  total_open_count: number;
  click_count: number;
  target_url: string | null;
  mute_url?: string;
  unsubscribe_url?: string;
  signal_note?: string;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;
