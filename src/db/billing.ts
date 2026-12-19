import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { randomId } from '../core/crypto.js';
import type { BillingReceipt, BillingSnapshot, BillingStore, CheckoutClaim } from '../core/stripe-billing.js';

export class D1BillingStore implements BillingStore {
  constructor(private readonly db: D1Database) {}

  async hasEvent(id: string): Promise<boolean> {
    return Boolean(await this.db.prepare('SELECT 1 FROM stripe_billing_events WHERE stripe_event_id = ?').bind(id).first());
  }

  async hasSubscription(id: string): Promise<boolean> {
    return Boolean(await this.db.prepare('SELECT 1 FROM stripe_subscriptions WHERE subscription_id = ?').bind(id).first());
  }

  async getRefundedInvoiceId(subscriptionId: string): Promise<string | null> {
    const row = await this.db
      .prepare('SELECT refunded_invoice_id FROM stripe_subscriptions WHERE subscription_id = ?')
      .bind(subscriptionId)
      .first<{ refunded_invoice_id: string | null }>();
    return row?.refunded_invoice_id ?? null;
  }

  async record(snapshot: BillingSnapshot | null, claim?: CheckoutClaim, event?: BillingReceipt): Promise<void> {
    const sql: D1PreparedStatement[] = [];
    const marker = event ? randomId('', 16) : '';
    if (event) {
      sql.push(this.db.prepare('INSERT OR IGNORE INTO stripe_billing_events VALUES (?, ?, ?)').bind(event.id, marker, event.receivedAt));
    }
    // Only the transaction that actually inserted the receipt may apply its changes.
    const guard = event ? 'EXISTS (SELECT 1 FROM stripe_billing_events WHERE stripe_event_id = ? AND receipt_marker = ?)' : '1';
    const bound = event ? [event.id, marker] : [];
    if (snapshot) {
      const { subscriptionId, customerId, livemode, plan, status, observedAt, refundedInvoiceId } = snapshot;
      sql.push(this.db.prepare(`INSERT INTO stripe_subscriptions
        (subscription_id, customer_id, livemode, plan, plan_status, plan_updated_at, observed_at, refunded_invoice_id)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}
        ON CONFLICT(subscription_id) DO UPDATE SET
          plan = excluded.plan, plan_status = excluded.plan_status,
          plan_updated_at = CASE WHEN stripe_subscriptions.plan <> excluded.plan THEN excluded.plan_updated_at ELSE stripe_subscriptions.plan_updated_at END,
          observed_at = excluded.observed_at,
          refunded_invoice_id = COALESCE(excluded.refunded_invoice_id, stripe_subscriptions.refunded_invoice_id)
        WHERE stripe_subscriptions.customer_id = excluded.customer_id AND stripe_subscriptions.livemode = excluded.livemode
          AND (stripe_subscriptions.observed_at < excluded.observed_at
            OR (stripe_subscriptions.observed_at = excluded.observed_at AND excluded.plan = 'free'))`)
        .bind(subscriptionId, customerId, livemode ? 1 : 0, plan, status, observedAt, observedAt, refundedInvoiceId ?? null, ...bound));
      if (claim) {
        sql.push(this.db.prepare(`INSERT OR IGNORE INTO pro_checkout_claims (session_hash, subscription_id, expires_at)
          SELECT ?, subscription_id, ? FROM stripe_subscriptions
          WHERE subscription_id = ? AND customer_id = ? AND livemode = ? AND plan = 'pro' AND ${guard}`)
          .bind(claim.sessionHash, claim.expiresAt, subscriptionId, customerId, livemode ? 1 : 0, ...bound));
      }
    }
    if (sql.length) await this.db.batch(sql);
  }

  async claim(sessionHash: string, keyHash: string, keyPrefix: string, now: number): Promise<{accountId: string} | null> {
    const fresh = randomId('acct', 16);
    await this.db.batch([
      this.db.prepare(`UPDATE pro_checkout_claims SET claimed_account_id = ?, claimed_key_hash = ?
        WHERE session_hash = ? AND expires_at >= ? AND claimed_account_id IS NULL
          AND EXISTS (SELECT 1 FROM stripe_subscriptions s WHERE s.subscription_id = pro_checkout_claims.subscription_id
                     AND s.plan = 'pro' AND s.account_id IS NULL)`)
        .bind(fresh, keyHash, sessionHash, now),
      this.db.prepare(`INSERT INTO accounts (id, api_key_hash, key_prefix, label, created_at)
        SELECT claimed_account_id, claimed_key_hash, ?, 'readBell Pro', ? FROM pro_checkout_claims
        WHERE session_hash = ? AND claimed_account_id = ?`).bind(keyPrefix, now, sessionHash, fresh),
      this.db.prepare(`UPDATE stripe_subscriptions SET account_id = ? WHERE account_id IS NULL
        AND subscription_id = (SELECT subscription_id FROM pro_checkout_claims WHERE session_hash = ? AND claimed_account_id = ?)`)
        .bind(fresh, sessionHash, fresh),
    ]);
    return this.db.prepare(`SELECT c.claimed_account_id AS accountId FROM pro_checkout_claims c
      JOIN stripe_subscriptions s ON s.subscription_id = c.subscription_id AND s.account_id = c.claimed_account_id
      WHERE c.session_hash = ? AND c.claimed_key_hash = ? AND c.expires_at >= ? AND s.plan = 'pro'`)
      .bind(sessionHash, keyHash, now).first<{accountId: string}>();
  }
}
