CREATE TABLE IF NOT EXISTS stripe_billing_events (
  stripe_event_id TEXT PRIMARY KEY,
  receipt_marker TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stripe_billing_events_received ON stripe_billing_events(received_at);

CREATE TABLE IF NOT EXISTS stripe_subscriptions (
  subscription_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  livemode INTEGER NOT NULL CHECK (livemode IN (0, 1)),
  account_id TEXT UNIQUE,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
  plan_status TEXT NOT NULL,
  plan_updated_at INTEGER NOT NULL,
  observed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pro_checkout_claims (
  session_hash TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL UNIQUE REFERENCES stripe_subscriptions(subscription_id),
  expires_at INTEGER NOT NULL,
  claimed_account_id TEXT,
  claimed_key_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_pro_checkout_claims_expiry ON pro_checkout_claims(expires_at);
