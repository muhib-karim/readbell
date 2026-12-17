CREATE TABLE IF NOT EXISTS hosted_quota (
  scope TEXT NOT NULL,
  day INTEGER NOT NULL,
  used INTEGER NOT NULL,
  PRIMARY KEY (scope, day)
);
CREATE INDEX IF NOT EXISTS idx_hosted_quota_day ON hosted_quota(day);
CREATE INDEX IF NOT EXISTS idx_hosted_email_retention ON emails(created_at);
CREATE INDEX IF NOT EXISTS idx_hosted_event_retention ON events(created_at);
CREATE INDEX IF NOT EXISTS idx_hosted_account_retention ON accounts(created_at);
CREATE INDEX IF NOT EXISTS idx_hosted_alert_account ON alert_targets(account_id);
