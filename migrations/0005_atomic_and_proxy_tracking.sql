ALTER TABLE emails ADD COLUMN proxy_open_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE emails ADD COLUMN self_open_window_sec INTEGER NOT NULL DEFAULT 5;
ALTER TABLE stripe_subscriptions ADD COLUMN refunded_invoice_id TEXT;
DROP INDEX IF EXISTS idx_hosted_alert_account;
DROP INDEX IF EXISTS idx_emails_timeout_scan;
CREATE INDEX IF NOT EXISTS idx_emails_timeout_scan
  ON emails(unopened_timeout_notified, replied_at, human_open_count, human_click_count, created_at);
