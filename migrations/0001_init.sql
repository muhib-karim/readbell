CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  api_key_hash TEXT UNIQUE NOT NULL,
  key_prefix TEXT NOT NULL,
  label TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS emails (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  recipient_hint TEXT,
  subject TEXT,
  provider_hint TEXT,
  track_clicks INTEGER NOT NULL DEFAULT 1,
  unopened_timeout_hours INTEGER NOT NULL DEFAULT 72,
  created_at INTEGER NOT NULL,
  first_human_open_at INTEGER,
  last_human_open_at INTEGER,
  human_open_count INTEGER NOT NULL DEFAULT 0,
  total_open_count INTEGER NOT NULL DEFAULT 0,
  click_count INTEGER NOT NULL DEFAULT 0,
  hot_interest_notified INTEGER NOT NULL DEFAULT 0,
  unopened_timeout_notified INTEGER NOT NULL DEFAULT 0,
  replied_at INTEGER
);

CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  email_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  target_url TEXT NOT NULL,
  label TEXT,
  click_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  email_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  classification TEXT NOT NULL,
  confidence TEXT NOT NULL,
  device TEXT NOT NULL,
  user_agent TEXT,
  ip_hash TEXT,
  link_id TEXT,
  target_url TEXT,
  metadata_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_targets (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  destination TEXT NOT NULL,
  secret TEXT,
  human_only INTEGER NOT NULL DEFAULT 1,
  events_json TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_emails_account_created ON emails(account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_emails_timeout_scan ON emails(replied_at, human_open_count, unopened_timeout_notified, created_at);
CREATE INDEX IF NOT EXISTS idx_events_account_created ON events(account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_email_created ON events(email_id, created_at);
CREATE INDEX IF NOT EXISTS idx_links_email ON links(email_id);
CREATE INDEX IF NOT EXISTS idx_alert_targets_account ON alert_targets(account_id);
