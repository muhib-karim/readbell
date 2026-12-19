export const INIT_TABLE_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    api_key_hash TEXT UNIQUE NOT NULL,
    key_prefix TEXT NOT NULL,
    label TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS emails (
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
    proxy_open_count INTEGER NOT NULL DEFAULT 0,
    click_count INTEGER NOT NULL DEFAULT 0,
    human_click_count INTEGER NOT NULL DEFAULT 0,
    hot_interest_notified INTEGER NOT NULL DEFAULT 0,
    unopened_timeout_notified INTEGER NOT NULL DEFAULT 0,
    replied_at INTEGER,
    muted INTEGER NOT NULL DEFAULT 0,
    last_alerted_at INTEGER,
    pixel_mode TEXT NOT NULL DEFAULT 'clean',
    self_open_window_sec INTEGER NOT NULL DEFAULT 5
  )`,
  `CREATE TABLE IF NOT EXISTS links (
    id TEXT PRIMARY KEY,
    email_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    target_url TEXT NOT NULL,
    label TEXT,
    click_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS events (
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
  )`,
  `CREATE TABLE IF NOT EXISTS alert_targets (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    destination TEXT NOT NULL,
    secret TEXT,
    human_only INTEGER NOT NULL DEFAULT 1,
    events_json TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    verified INTEGER NOT NULL DEFAULT 1,
    verification_token_hash TEXT,
    verification_expires_at INTEGER,
    cooldown_minutes INTEGER NOT NULL DEFAULT 15,
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    last_delivered_at INTEGER
  )`,
];

export const INIT_INDEX_STATEMENTS: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS idx_emails_account_created ON emails(account_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_emails_timeout_scan ON emails(unopened_timeout_notified, replied_at, human_open_count, human_click_count, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_events_account_created ON events(account_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_events_email_created ON events(email_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_events_click_burst ON events(email_id, event_type, ip_hash, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_links_email ON links(email_id)`,
  `CREATE INDEX IF NOT EXISTS idx_alert_targets_account ON alert_targets(account_id)`,
  `CREATE INDEX IF NOT EXISTS idx_alert_targets_verify ON alert_targets(verification_token_hash)`,
];

export const INIT_SCHEMA_STATEMENTS: readonly string[] = [
  ...INIT_TABLE_STATEMENTS,
  ...INIT_INDEX_STATEMENTS,
];
