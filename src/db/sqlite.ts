import { DatabaseSync } from 'node:sqlite';
import type {
  AccountRecord,
  AlertTargetRecord,
  EmailRecord,
  EventRecord,
  LinkRecord,
} from '../types.js';
import type { ListEventsOptions, StorageAdapter } from './adapter.js';
import { ServiceError } from '../core/service.js';
import { INIT_INDEX_STATEMENTS, INIT_TABLE_STATEMENTS } from './schema.js';

const UPGRADE_ALTERS: readonly string[] = [
  `ALTER TABLE emails ADD COLUMN muted INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE emails ADD COLUMN last_alerted_at INTEGER`,
  `ALTER TABLE emails ADD COLUMN pixel_mode TEXT NOT NULL DEFAULT 'clean'`,
  `ALTER TABLE emails ADD COLUMN human_click_count INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE emails ADD COLUMN proxy_open_count INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE emails ADD COLUMN self_open_window_sec INTEGER NOT NULL DEFAULT 5`,
  `ALTER TABLE alert_targets ADD COLUMN verified INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE alert_targets ADD COLUMN verification_token_hash TEXT`,
  `ALTER TABLE alert_targets ADD COLUMN verification_expires_at INTEGER`,
  `ALTER TABLE alert_targets ADD COLUMN cooldown_minutes INTEGER NOT NULL DEFAULT 15`,
  `ALTER TABLE alert_targets ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE alert_targets ADD COLUMN last_error TEXT`,
  `ALTER TABLE alert_targets ADD COLUMN last_delivered_at INTEGER`,
];

export class SqliteAdapter implements StorageAdapter {
  private readonly db: DatabaseSync;

  constructor(filename = ':memory:') {
    this.db = new DatabaseSync(filename);
    if (filename !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA busy_timeout = 5000;');
    for (const stmt of INIT_TABLE_STATEMENTS) {
      this.db.exec(stmt);
    }
    for (const alter of UPGRADE_ALTERS) {
      try {
        this.db.exec(alter);
      } catch (err) {
        if (!String(err).includes('duplicate column')) throw err;
      }
    }
    for (const stmt of INIT_INDEX_STATEMENTS) {
      this.db.exec(stmt);
    }
  }

  close(): void {
    this.db.close();
  }

  async createAccount(account: AccountRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO accounts (id, api_key_hash, key_prefix, label, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        account.id,
        account.api_key_hash,
        account.key_prefix,
        account.label ?? null,
        account.created_at
      );
  }

  async getAccountByKeyHash(apiKeyHash: string): Promise<AccountRecord | null> {
    const row = this.db
      .prepare(
        `SELECT id, api_key_hash, key_prefix, label, created_at
         FROM accounts WHERE api_key_hash = ? LIMIT 1`
      )
      .get(apiKeyHash) as AccountRecord | undefined;
    return row ?? null;
  }

  async createEmail(email: EmailRecord): Promise<void> {
    this.db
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
      .run(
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
      );
  }

  async getEmailById(id: string): Promise<EmailRecord | null> {
    const row = this.db
      .prepare(`SELECT * FROM emails WHERE id = ? LIMIT 1`)
      .get(id) as EmailRecord | undefined;
    return row ?? null;
  }

  async listEmailsByAccount(accountId: string, limit = 50): Promise<EmailRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    return this.db
      .prepare(
        `SELECT * FROM emails WHERE account_id = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(accountId, safeLimit) as unknown as EmailRecord[];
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
    const values: (string | number | null)[] = [];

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
    this.db
      .prepare(`UPDATE emails SET ${sets.join(', ')} WHERE id = ?`)
      .run(...values);
  }

  async recordEmailOpenCounters(
    emailId: string,
    opts: { isHuman: boolean; isProxyPrefetch: boolean; nowMs: number }
  ): Promise<EmailRecord | null> {
    const h = opts.isHuman ? 1 : 0;
    const p = opts.isProxyPrefetch ? 1 : 0;
    this.db
      .prepare(
        `UPDATE emails SET
          total_open_count = total_open_count + 1,
          human_open_count = human_open_count + ?,
          proxy_open_count = proxy_open_count + ?,
          first_human_open_at = CASE WHEN ? = 1 AND first_human_open_at IS NULL THEN ? ELSE first_human_open_at END,
          last_human_open_at = CASE WHEN ? = 1 THEN ? ELSE last_human_open_at END
         WHERE id = ?`
      )
      .run(h, p, h, opts.nowMs, h, opts.nowMs, emailId);
    return this.getEmailById(emailId);
  }

  async recordEmailClickCounters(
    emailId: string,
    opts: { isHuman: boolean }
  ): Promise<EmailRecord | null> {
    const h = opts.isHuman ? 1 : 0;
    this.db
      .prepare(
        `UPDATE emails SET
          click_count = click_count + 1,
          human_click_count = human_click_count + ?
         WHERE id = ?`
      )
      .run(h, emailId);
    return this.getEmailById(emailId);
  }

  async claimHotInterest(emailId: string): Promise<boolean> {
    const res = this.db
      .prepare(
        `UPDATE emails SET hot_interest_notified = 1 WHERE id = ? AND hot_interest_notified = 0`
      )
      .run(emailId);
    return Number(res.changes ?? 0) === 1;
  }

  async claimUnopenedTimeout(emailId: string): Promise<boolean> {
    const res = this.db
      .prepare(
        `UPDATE emails SET unopened_timeout_notified = 1
         WHERE id = ? AND unopened_timeout_notified = 0 AND replied_at IS NULL AND human_open_count = 0 AND human_click_count = 0`
      )
      .run(emailId);
    return Number(res.changes ?? 0) === 1;
  }

  async findDueUnopenedEmails(nowMs: number, limit = 100): Promise<EmailRecord[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    return this.db
      .prepare(
        `SELECT * FROM emails
         WHERE replied_at IS NULL
           AND human_open_count = 0
           AND human_click_count = 0
           AND unopened_timeout_hours > 0
           AND unopened_timeout_notified = 0
           AND (created_at + (unopened_timeout_hours * 3600000)) <= ?
         ORDER BY created_at ASC
         LIMIT ?`
      )
      .all(nowMs, safeLimit) as unknown as EmailRecord[];
  }

  async createLink(link: LinkRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO links (id, email_id, account_id, target_url, label, click_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        link.id,
        link.email_id,
        link.account_id,
        link.target_url,
        link.label ?? null,
        link.click_count,
        link.created_at
      );
  }

  async getLinkById(id: string): Promise<LinkRecord | null> {
    const row = this.db
      .prepare(`SELECT * FROM links WHERE id = ? LIMIT 1`)
      .get(id) as LinkRecord | undefined;
    return row ?? null;
  }

  async listLinksByEmail(emailId: string): Promise<LinkRecord[]> {
    return this.db
      .prepare(`SELECT * FROM links WHERE email_id = ? ORDER BY created_at ASC`)
      .all(emailId) as unknown as LinkRecord[];
  }

  async incrementLinkClickCount(id: string): Promise<void> {
    this.db
      .prepare(`UPDATE links SET click_count = click_count + 1 WHERE id = ?`)
      .run(id);
  }

  async createEvent(event: EventRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO events (
          id, email_id, account_id, event_type, classification,
          confidence, device, user_agent, ip_hash, link_id,
          target_url, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        event.id,
        event.email_id,
        event.account_id,
        event.event_type,
        event.classification,
        event.confidence,
        event.device,
        event.user_agent ?? null,
        event.ip_hash ?? null,
        event.link_id ?? null,
        event.target_url ?? null,
        event.metadata_json ?? null,
        event.created_at
      );
  }

  async listEvents(options: ListEventsOptions): Promise<EventRecord[]> {
    const clauses: string[] = ['account_id = ?'];
    const params: (string | number)[] = [options.accountId];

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

    return this.db
      .prepare(
        `SELECT * FROM events
         WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`
      )
      .all(...params) as unknown as EventRecord[];
  }

  async countRecentHumanOpens(emailId: string, sinceMs: number): Promise<number> {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM events
         WHERE email_id = ?
           AND event_type = 'email.opened'
           AND classification = 'human_likely'
           AND created_at >= ?`
      )
      .get(emailId, sinceMs) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  async countRecentDistinctClickedLinksByIp(
    emailId: string,
    ipHash: string,
    sinceMs: number
  ): Promise<number> {
    const row = this.db
      .prepare(
        `SELECT COUNT(DISTINCT link_id) AS cnt FROM events
         WHERE email_id = ?
           AND event_type = 'email.link_clicked'
           AND ip_hash = ?
           AND link_id IS NOT NULL
           AND created_at >= ?`
      )
      .get(emailId, ipHash, sinceMs) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  async createAlertTarget(target: AlertTargetRecord, maxTargets = 25): Promise<void> {
    const res = this.db
      .prepare(
        `INSERT INTO alert_targets (
          id, account_id, channel, destination, secret,
          human_only, events_json, enabled, created_at,
          verified, verification_token_hash, verification_expires_at,
          cooldown_minutes, consecutive_failures, last_error, last_delivered_at
        ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE (SELECT COUNT(*) FROM alert_targets WHERE account_id = ?) < ?
           AND NOT EXISTS (SELECT 1 FROM alert_targets WHERE account_id = ? AND channel = ? AND destination = ?)`
      )
      .run(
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
        target.account_id,
        maxTargets,
        target.account_id,
        target.channel,
        target.destination
      );
    if (Number(res.changes ?? 0) !== 1) {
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
    const row = this.db
      .prepare(
        `SELECT * FROM alert_targets WHERE id = ? AND account_id = ? LIMIT 1`
      )
      .get(id, accountId) as AlertTargetRecord | undefined;
    return row ?? null;
  }

  async verifyAlertTargetByTokenHash(
    tokenHash: string,
    nowMs: number
  ): Promise<AlertTargetRecord | null> {
    const existing = this.db
      .prepare(
        `SELECT * FROM alert_targets
         WHERE verification_token_hash = ? AND (verification_expires_at IS NULL OR verification_expires_at >= ?)
         LIMIT 1`
      )
      .get(tokenHash, nowMs) as AlertTargetRecord | undefined;
    if (!existing) return null;
    const upd = this.db
      .prepare(
        `UPDATE alert_targets
         SET verified = 1, verification_token_hash = NULL, verification_expires_at = NULL
         WHERE id = ? AND verification_token_hash = ?`
      )
      .run(existing.id, tokenHash);
    if (Number(upd.changes ?? 0) !== 1) return null;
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
    const values: (string | number | null)[] = [
      patch.consecutive_failures,
      patch.last_error,
    ];
    if (patch.enabled !== undefined) {
      sets.push('enabled = ?');
      values.push(patch.enabled);
    }
    if ('last_delivered_at' in patch) {
      sets.push('last_delivered_at = ?');
      values.push(patch.last_delivered_at ?? null);
    }
    values.push(id);
    this.db
      .prepare(`UPDATE alert_targets SET ${sets.join(', ')} WHERE id = ?`)
      .run(...values);
  }

  async disableAlertTargetById(id: string, accountId?: string): Promise<boolean> {
    const res = accountId
      ? this.db
          .prepare(`UPDATE alert_targets SET enabled = 0 WHERE id = ? AND account_id = ?`)
          .run(id, accountId)
      : this.db
          .prepare(`UPDATE alert_targets SET enabled = 0 WHERE id = ?`)
          .run(id);
    return Number(res.changes ?? 0) > 0;
  }

  async listAlertTargets(accountId: string): Promise<AlertTargetRecord[]> {
    return this.db
      .prepare(
        `SELECT * FROM alert_targets WHERE account_id = ? ORDER BY created_at DESC`
      )
      .all(accountId) as unknown as AlertTargetRecord[];
  }

  async deleteAlertTarget(id: string, accountId: string): Promise<boolean> {
    const res = this.db
      .prepare(`DELETE FROM alert_targets WHERE id = ? AND account_id = ?`)
      .run(id, accountId);
    return Number(res.changes ?? 0) > 0;
  }
}
