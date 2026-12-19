ALTER TABLE emails ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE emails ADD COLUMN last_alerted_at INTEGER;
ALTER TABLE emails ADD COLUMN pixel_mode TEXT NOT NULL DEFAULT 'clean';
ALTER TABLE emails ADD COLUMN human_click_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE alert_targets ADD COLUMN verified INTEGER NOT NULL DEFAULT 1;
ALTER TABLE alert_targets ADD COLUMN verification_token_hash TEXT;
ALTER TABLE alert_targets ADD COLUMN verification_expires_at INTEGER;
ALTER TABLE alert_targets ADD COLUMN cooldown_minutes INTEGER NOT NULL DEFAULT 15;
ALTER TABLE alert_targets ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE alert_targets ADD COLUMN last_error TEXT;
ALTER TABLE alert_targets ADD COLUMN last_delivered_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_alert_targets_verify ON alert_targets(verification_token_hash);
CREATE INDEX IF NOT EXISTS idx_events_click_burst ON events(email_id, event_type, ip_hash, created_at);
