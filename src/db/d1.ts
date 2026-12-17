import type { D1Database } from '@cloudflare/workers-types';
import type {
  AccountRecord,
  AlertTargetRecord,
  EmailRecord,
  EventRecord,
  LinkRecord,
} from '../types.js';
import type { ListEventsOptions, StorageAdapter } from './adapter.js';

export class D1Adapter implements StorageAdapter {
  constructor(private readonly db: D1Database) {}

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
        `SELECT id, api_key_hash, key_prefix, label, created_at
         FROM accounts WHERE api_key_hash = ? LIMIT 1`
      )
      .bind(apiKeyHash)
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
          human_open_count, total_open_count, click_count,
          hot_interest_notified, unopened_timeout_notified, replied_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        email.click_count,
        email.hot_interest_notified,
        email.unopened_timeout_notified,
        email.replied_at ?? null
      )
      .run();
  }

  async getEmailById(id: string): Promise<EmailRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM emails WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<EmailRecord>();
    return row ?? null;
  }

  async listEmailsByAccount(accountId: string, limit = 50): Promise<EmailRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const { results } = await this.db
      .prepare(
        `SELECT * FROM emails WHERE account_id = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .bind(accountId, safeLimit)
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
      click_count?: number;
      hot_interest_notified?: number;
      unopened_timeout_notified?: number;
      replied_at?: number | null;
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
    if ('click_count' in patch && patch.click_count !== undefined) {
      sets.push('click_count = ?');
      values.push(patch.click_count);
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

    if (sets.length === 0) return;

    values.push(id);
    await this.db
      .prepare(`UPDATE emails SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...values)
      .run();
  }

  async findDueUnopenedEmails(nowMs: number, limit = 100): Promise<EmailRecord[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const { results } = await this.db
      .prepare(
        `SELECT * FROM emails
         WHERE replied_at IS NULL
           AND human_open_count = 0
           AND unopened_timeout_hours > 0
           AND unopened_timeout_notified = 0
           AND (created_at + (unopened_timeout_hours * 3600000)) <= ?
         ORDER BY created_at ASC
         LIMIT ?`
      )
      .bind(nowMs, safeLimit)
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
      .prepare(`SELECT * FROM links WHERE id = ? LIMIT 1`)
      .bind(id)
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
        event.user_agent ?? null,
        event.ip_hash ?? null,
        event.link_id ?? null,
        event.target_url ?? null,
        event.metadata_json ?? null,
        event.created_at
      )
      .run();
  }

  async listEvents(options: ListEventsOptions): Promise<EventRecord[]> {
    const clauses: string[] = ['account_id = ?'];
    const params: unknown[] = [options.accountId];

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

  async createAlertTarget(target: AlertTargetRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO alert_targets (
          id, account_id, channel, destination, secret,
          human_only, events_json, enabled, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        target.id,
        target.account_id,
        target.channel,
        target.destination,
        target.secret ?? null,
        target.human_only,
        target.events_json,
        target.enabled,
        target.created_at
      )
      .run();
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
