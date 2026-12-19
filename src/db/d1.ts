import type { D1Database } from '@cloudflare/workers-types';
import type {
  AccountRecord,
  AlertTargetRecord,
  EmailRecord,
  EventRecord,
  LinkRecord,
} from '../types.js';
import type { ListEventsOptions, StorageAdapter } from './adapter.js';
import { ServiceError } from '../core/service.js';

export class D1Adapter implements StorageAdapter {
  constructor(
    private readonly db: D1Database,
    private readonly managed = false,
    private readonly sandboxBilling = false
  ) {}

  private cutoff(days = 30) {
    return this.managed ? Date.now() - days * 86_400_000 : 0;
  }

  async reserveHostedQuota(scope: string, day: number, maximum: number): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT INTO hosted_quota (scope, day, used) VALUES (?, ?, 1)
         ON CONFLICT (scope, day) DO UPDATE SET used = used + 1 WHERE used < ?`
      )
      .bind(scope, day, maximum)
      .run();
    return (result.meta.changes ?? 0) === 1;
  }

  async getHostedPlan(accountId: string): Promise<'free' | 'pro'> {
    if (!this.managed) return 'free';
    const row = await this.db
      .prepare(
        'SELECT plan FROM stripe_subscriptions WHERE account_id = ? AND (livemode = 1 OR ? = 1)'
      )
      .bind(accountId, this.sandboxBilling ? 1 : 0)
      .first<{ plan: string }>();
    return row?.plan === 'pro' ? 'pro' : 'free';
  }

  async purgeHostedData(now: number): Promise<void> {
    if (!this.managed) return;
    const mailCutoff = now - 30 * 86_400_000;
    const linkCutoff = now - 90 * 86_400_000;
    const acctCutoff = now - 90 * 86_400_000;
    const batch = 100;
    const tables = [
      this.db
        .prepare(
          'DELETE FROM events WHERE id IN (SELECT id FROM events WHERE created_at < ? ORDER BY created_at LIMIT ?)'
        )
        .bind(mailCutoff, batch),
      this.db
        .prepare(
          'DELETE FROM events WHERE id IN (SELECT events.id FROM events JOIN emails ON emails.id = events.email_id WHERE emails.created_at < ? ORDER BY events.created_at LIMIT ?)'
        )
        .bind(mailCutoff, batch),
      this.db
        .prepare(
          'DELETE FROM links WHERE email_id IN (SELECT id FROM emails WHERE created_at < ? ORDER BY created_at LIMIT ?)'
        )
        .bind(linkCutoff, batch),
      this.db
        .prepare(
          'DELETE FROM emails WHERE id IN (SELECT emails.id FROM emails WHERE emails.created_at < ? AND NOT EXISTS (SELECT 1 FROM events WHERE events.email_id = emails.id) AND NOT EXISTS (SELECT 1 FROM links WHERE links.email_id = emails.id) ORDER BY emails.created_at LIMIT ?)'
        )
        .bind(mailCutoff, batch),
      ...['alert_targets', 'accounts'].map((table) =>
        this.db
          .prepare(
            `DELETE FROM ${table} WHERE ${table === 'accounts' ? 'id' : 'account_id'} IN (
              SELECT a.id FROM accounts a LEFT JOIN stripe_subscriptions s ON s.account_id = a.id
              WHERE NOT (COALESCE(s.plan, 'free') = 'pro' AND (s.livemode = 1 OR ? = 1))
                AND MAX(a.created_at, COALESCE(s.plan_updated_at, 0)) < ?
                AND NOT EXISTS (SELECT 1 FROM emails e WHERE e.account_id = a.id AND e.created_at >= ?)
              ORDER BY a.created_at, a.id LIMIT ?)`
          )
          .bind(this.sandboxBilling ? 1 : 0, acctCutoff, mailCutoff, batch)
      ),
      this.db
        .prepare(
          'DELETE FROM pro_checkout_claims WHERE session_hash IN (SELECT session_hash FROM pro_checkout_claims WHERE expires_at < ? LIMIT ?)'
        )
        .bind(now, batch),
      this.db
        .prepare(
          'DELETE FROM stripe_billing_events WHERE stripe_event_id IN (SELECT stripe_event_id FROM stripe_billing_events WHERE received_at < ? LIMIT ?)'
        )
        .bind(mailCutoff, batch),
      this.db
        .prepare(
          'DELETE FROM hosted_quota WHERE rowid IN (SELECT rowid FROM hosted_quota WHERE day < ? LIMIT ?)'
        )
        .bind(Math.floor(now / 86_400_000) - 1, 500),
    ];
    await this.db.batch(tables);
  }

  async createAccount(account: AccountRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO accounts (id, api_key_hash, key_prefix, label, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(
        account.id,
        account.api_key_hash,
        account.key_prefix,
        account.label ?? null,
        account.created_at
      )
      .run();
  }

  async getAccountByKeyHash(apiKeyHash: string): Promise<AccountRecord | null> {
    const row = await this.db
      .prepare(
        this.managed
          ? `SELECT a.id, a.api_key_hash, a.key_prefix, a.label, a.created_at FROM accounts a
             LEFT JOIN stripe_subscriptions s ON s.account_id = a.id
             WHERE a.api_key_hash = ? AND (s.plan = 'pro' OR MAX(a.created_at, COALESCE(s.plan_updated_at, 0)) >= ?)
               AND (s.livemode IS NULL OR s.livemode = 1 OR ? = 1) LIMIT 1`
          : `SELECT id, api_key_hash, key_prefix, label, created_at FROM accounts WHERE api_key_hash = ? AND created_at >= ? LIMIT 1`
      )
      .bind(
        apiKeyHash,
        this.cutoff(90),
        ...(this.managed ? [this.sandboxBilling ? 1 : 0] : [])
      )
      .first<AccountRecord>();
    return row ?? null;
  }

  async createEmail(email: EmailRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO emails (
          id, account_id, recipient_hint, subject, provider_hint,
          track_clicks, unopened_timeout_hours, created_at,
          first_human_open_at, last_human_open_at,
          human_open_count, total_open_count, proxy_open_count,
          click_count, human_click_count,
          hot_interest_notified, unopened_timeout_notified, replied_at,
          muted, last_alerted_at, pixel_mode, self_open_window_sec
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        email.id,
        email.account_id,
        email.recipient_hint ?? null,
        email.subject ?? null,
        email.provider_hint ?? null,
        email.track_clicks,
        email.unopened_timeout_hours,
        email.created_at,
        email.first_human_open_at ?? null,
        email.last_human_open_at ?? null,
        email.human_open_count,
        email.total_open_count,
        email.proxy_open_count ?? 0,
        email.click_count,
        email.human_click_count,
        email.hot_interest_notified,
        email.unopened_timeout_notified,
        email.replied_at ?? null,
        email.muted,
        email.last_alerted_at ?? null,
        email.pixel_mode,
        email.self_open_window_sec ?? 5
      )
      .run();
  }

  async getEmailById(id: string): Promise<EmailRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM emails WHERE id = ? AND created_at >= ? LIMIT 1`)
      .bind(id, this.cutoff())
      .first<EmailRecord>();
    return row ?? null;
  }

  async listEmailsByAccount(accountId: string, limit = 50): Promise<EmailRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const { results } = await this.db
      .prepare(
        `SELECT * FROM emails WHERE account_id = ? AND created_at >= ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .bind(accountId, this.cutoff(), safeLimit)
      .all<EmailRecord>();
    return results ?? [];
  }

  async updateEmailStats(
    id: string,
    patch: {
      first_human_open_at?: number | null;
      last_human_open_at?: number | null;
      human_open_count?: number;
      total_open_count?: number;
      proxy_open_count?: number;
      click_count?: number;
      human_click_count?: number;
      hot_interest_notified?: number;
      unopened_timeout_notified?: number;
      replied_at?: number | null;
      muted?: number;
      last_alerted_at?: number | null;
    }
  ): Promise<void> {
    const sets: string[] = [];
    const values: unknown[] = [];

    if ('first_human_open_at' in patch) {
      sets.push('first_human_open_at = ?');
      values.push(patch.first_human_open_at ?? null);
    }
    if ('last_human_open_at' in patch) {
      sets.push('last_human_open_at = ?');
      values.push(patch.last_human_open_at ?? null);
    }
    if ('human_open_count' in patch && patch.human_open_count !== undefined) {
      sets.push('human_open_count = ?');
      values.push(patch.human_open_count);
    }
    if ('total_open_count' in patch && patch.total_open_count !== undefined) {
      sets.push('total_open_count = ?');
      values.push(patch.total_open_count);
    }
    if ('proxy_open_count' in patch && patch.proxy_open_count !== undefined) {
      sets.push('proxy_open_count = ?');
      values.push(patch.proxy_open_count);
    }
    if ('click_count' in patch && patch.click_count !== undefined) {
      sets.push('click_count = ?');
      values.push(patch.click_count);
    }
    if ('human_click_count' in patch && patch.human_click_count !== undefined) {
      sets.push('human_click_count = ?');
      values.push(patch.human_click_count);
    }
    if ('hot_interest_notified' in patch && patch.hot_interest_notified !== undefined) {
      sets.push('hot_interest_notified = ?');
      values.push(patch.hot_interest_notified);
    }
    if (
      'unopened_timeout_notified' in patch &&
      patch.unopened_timeout_notified !== undefined
    ) {
      sets.push('unopened_timeout_notified = ?');
      values.push(patch.unopened_timeout_notified);
    }
    if ('replied_at' in patch) {
      sets.push('replied_at = ?');
      values.push(patch.replied_at ?? null);
    }
    if ('muted' in patch && patch.muted !== undefined) {
      sets.push('muted = ?');
      values.push(patch.muted);
    }
    if ('last_alerted_at' in patch) {
      sets.push('last_alerted_at = ?');
      values.push(patch.last_alerted_at ?? null);
    }

    if (sets.length === 0) return;

    values.push(id);
    await this.db
      .prepare(`UPDATE emails SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...values)
      .run();
  }

  async recordEmailOpenCounters(
    emailId: string,
    opts: { isHuman: boolean; isProxyPrefetch: boolean; nowMs: number }
  ): Promise<EmailRecord | null> {
    const h = opts.isHuman ? 1 : 0;
    const p = opts.isProxyPrefetch ? 1 : 0;
    await this.db
      .prepare(
        `UPDATE emails SET
          total_open_count = total_open_count + 1,
          human_open_count = human_open_count + ?,
          proxy_open_count = proxy_open_count + ?,
          first_human_open_at = CASE WHEN ? = 1 AND first_human_open_at IS NULL THEN ? ELSE first_human_open_at END,
          last_human_open_at = CASE WHEN ? = 1 THEN ? ELSE last_human_open_at END
         WHERE id = ?`
      )
      .bind(h, p, h, opts.nowMs, h, opts.nowMs, emailId)
      .run();
    return this.getEmailById(emailId);
  }

  async recordEmailClickCounters(
    emailId: string,
    opts: { isHuman: boolean }
  ): Promise<EmailRecord | null> {
    const h = opts.isHuman ? 1 : 0;
    await this.db
      .prepare(
        `UPDATE emails SET
          click_count = click_count + 1,
          human_click_count = human_click_count + ?
         WHERE id = ?`
      )
      .bind(h, emailId)
      .run();
    return this.getEmailById(emailId);
  }

  async claimHotInterest(emailId: string): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE emails SET hot_interest_notified = 1 WHERE id = ? AND hot_interest_notified = 0`
      )
      .bind(emailId)
      .run();
    return Number(res.meta?.changes ?? 0) === 1;
  }

  async claimUnopenedTimeout(emailId: string): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE emails SET unopened_timeout_notified = 1
         WHERE id = ? AND unopened_timeout_notified = 0 AND replied_at IS NULL AND human_open_count = 0 AND human_click_count = 0`
      )
      .bind(emailId)
      .run();
    return Number(res.meta?.changes ?? 0) === 1;
  }

  async findDueUnopenedEmails(nowMs: number, limit = 100): Promise<EmailRecord[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const { results } = await this.db
      .prepare(
        `SELECT * FROM emails
         WHERE replied_at IS NULL
           AND human_open_count = 0
           AND human_click_count = 0
           AND unopened_timeout_hours > 0
           AND unopened_timeout_notified = 0
           AND created_at >= ?
           AND (created_at + (unopened_timeout_hours * 3600000)) <= ?
         ORDER BY created_at ASC
         LIMIT ?`
      )
      .bind(this.cutoff(), nowMs, safeLimit)
      .all<EmailRecord>();
    return results ?? [];
  }

  async createLink(link: LinkRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO links (id, email_id, account_id, target_url, label, click_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        link.id,
        link.email_id,
        link.account_id,
        link.target_url,
        link.label ?? null,
        link.click_count,
        link.created_at
      )
      .run();
  }

  async getLinkById(id: string): Promise<LinkRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT links.* FROM links JOIN emails ON emails.id = links.email_id WHERE links.id = ? AND emails.created_at >= ? LIMIT 1`
      )
      .bind(id, this.cutoff(90))
      .first<LinkRecord>();
    return row ?? null;
  }

  async listLinksByEmail(emailId: string): Promise<LinkRecord[]> {
    const { results } = await this.db
      .prepare(`SELECT * FROM links WHERE email_id = ? ORDER BY created_at ASC`)
      .bind(emailId)
      .all<LinkRecord>();
    return results ?? [];
  }

  async incrementLinkClickCount(id: string): Promise<void> {
    await this.db
      .prepare(`UPDATE links SET click_count = click_count + 1 WHERE id = ?`)
      .bind(id)
      .run();
  }

  async createEvent(event: EventRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO events (
          id, email_id, account_id, event_type, classification,
          confidence, device, user_agent, ip_hash, link_id,
          target_url, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        event.id,
        event.email_id,
        event.account_id,
        event.event_type,
        event.classification,
        event.confidence,
        event.device,
        this.managed ? null : event.user_agent ?? null,
        event.ip_hash ?? null,
        event.link_id ?? null,
        event.target_url ?? null,
        event.metadata_json ?? null,
        event.created_at
      )
      .run();
  }

  async listEvents(options: ListEventsOptions): Promise<EventRecord[]> {
    const clauses: string[] = [
      'account_id = ?',
      'created_at >= ?',
      'email_id IN (SELECT id FROM emails WHERE account_id = ? AND created_at >= ?)',
    ];
    const params: unknown[] = [
      options.accountId,
      this.cutoff(),
      options.accountId,
      this.cutoff(),
    ];

    if (options.since !== undefined) {
      clauses.push('created_at >= ?');
      params.push(options.since);
    }
    if (options.emailId) {
      clauses.push('email_id = ?');
      params.push(options.emailId);
    }
    if (options.humanOnly) {
      clauses.push(`classification = 'human_likely'`);
    }

    const safeLimit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)));
    params.push(safeLimit);

    const { results } = await this.db
      .prepare(
        `SELECT * FROM events
         WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`
      )
      .bind(...params)
      .all<EventRecord>();
    return results ?? [];
  }

  async countRecentHumanOpens(emailId: string, sinceMs: number): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM events
         WHERE email_id = ?
           AND event_type = 'email.opened'
           AND classification = 'human_likely'
           AND created_at >= ?`
      )
      .bind(emailId, sinceMs)
      .first<{ cnt: number | string }>();
    return Number(row?.cnt ?? 0);
  }

  async countRecentDistinctClickedLinksByIp(
    emailId: string,
    ipHash: string,
    sinceMs: number
  ): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(DISTINCT link_id) AS cnt FROM events
         WHERE email_id = ?
           AND event_type = 'email.link_clicked'
           AND ip_hash = ?
           AND link_id IS NOT NULL
           AND created_at >= ?`
      )
      .bind(emailId, ipHash, sinceMs)
      .first<{ cnt: number | string }>();
    return Number(row?.cnt ?? 0);
  }

  async createAlertTarget(target: AlertTargetRecord, maxTargets = 25): Promise<void> {
    const fields = [
      target.id,
      target.account_id,
      target.channel,
      target.destination,
      target.secret ?? null,
      target.human_only,
      target.events_json,
      target.enabled,
      target.created_at,
      target.verified,
      target.verification_token_hash ?? null,
      target.verification_expires_at ?? null,
      target.cooldown_minutes,
      target.consecutive_failures,
      target.last_error ?? null,
      target.last_delivered_at ?? null,
    ];
    const head = `INSERT INTO alert_targets (
      id, account_id, channel, destination, secret, human_only, events_json, enabled, created_at,
      verified, verification_token_hash, verification_expires_at, cooldown_minutes, consecutive_failures, last_error, last_delivered_at
    )`;
    if (!this.managed) {
      await this.db
        .prepare(`${head} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(...fields)
        .run();
      return;
    }
    const result = await this.db
      .prepare(
        `${head} SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE (SELECT COUNT(*) FROM alert_targets WHERE account_id = ?) < ?
           AND NOT EXISTS (SELECT 1 FROM alert_targets WHERE account_id = ? AND channel = ? AND destination = ?)`
      )
      .bind(
        ...fields,
        target.account_id,
        maxTargets,
        target.account_id,
        target.channel,
        target.destination
      )
      .run();
    if (result.meta.changes !== 1) {
      throw new ServiceError(
        409,
        'alert_limit',
        `At most ${maxTargets} distinct alert targets per account, or destination already configured`
      );
    }
  }

  async getAlertTargetById(
    id: string,
    accountId: string
  ): Promise<AlertTargetRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT * FROM alert_targets WHERE id = ? AND account_id = ? LIMIT 1`
      )
      .bind(id, accountId)
      .first<AlertTargetRecord>();
    return row ?? null;
  }

  async verifyAlertTargetByTokenHash(
    tokenHash: string,
    nowMs: number
  ): Promise<AlertTargetRecord | null> {
    const existing = await this.db
      .prepare(
        `SELECT * FROM alert_targets
         WHERE verification_token_hash = ? AND (verification_expires_at IS NULL OR verification_expires_at >= ?)
         LIMIT 1`
      )
      .bind(tokenHash, nowMs)
      .first<AlertTargetRecord>();
    if (!existing) return null;
    const res = await this.db
      .prepare(
        `UPDATE alert_targets
         SET verified = 1, verification_token_hash = NULL, verification_expires_at = NULL
         WHERE id = ? AND verification_token_hash = ?`
      )
      .bind(existing.id, tokenHash)
      .run();
    if (Number(res.meta?.changes ?? 0) !== 1) return null;
    return {
      ...existing,
      verified: 1,
      verification_token_hash: null,
      verification_expires_at: null,
    };
  }

  async updateAlertTargetHealth(
    id: string,
    patch: {
      consecutive_failures: number;
      enabled?: number;
      last_error: string | null;
      last_delivered_at?: number | null;
    }
  ): Promise<void> {
    const sets = ['consecutive_failures = ?', 'last_error = ?'];
    const values: unknown[] = [patch.consecutive_failures, patch.last_error];
    if (patch.enabled !== undefined) {
      sets.push('enabled = ?');
      values.push(patch.enabled);
    }
    if ('last_delivered_at' in patch) {
      sets.push('last_delivered_at = ?');
      values.push(patch.last_delivered_at ?? null);
    }
    values.push(id);
    await this.db
      .prepare(`UPDATE alert_targets SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...values)
      .run();
  }

  async disableAlertTargetById(id: string, accountId?: string): Promise<boolean> {
    const res = accountId
      ? await this.db
          .prepare(`UPDATE alert_targets SET enabled = 0 WHERE id = ? AND account_id = ?`)
          .bind(id, accountId)
          .run()
      : await this.db
          .prepare(`UPDATE alert_targets SET enabled = 0 WHERE id = ?`)
          .bind(id)
          .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  async listAlertTargets(accountId: string): Promise<AlertTargetRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM alert_targets WHERE account_id = ? ORDER BY created_at DESC`
      )
      .bind(accountId)
      .all<AlertTargetRecord>();
    return results ?? [];
  }

  async deleteAlertTarget(id: string, accountId: string): Promise<boolean> {
    const res = await this.db
      .prepare(`DELETE FROM alert_targets WHERE id = ? AND account_id = ?`)
      .bind(id, accountId)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }
}
