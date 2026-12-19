import type {
  AccountRecord,
  AlertTargetRecord,
  EmailRecord,
  EventRecord,
  LinkRecord,
} from '../types.js';

export interface ListEventsOptions {
  accountId: string;
  since?: number;
  emailId?: string;
  humanOnly?: boolean;
  limit?: number;
}

export interface StorageAdapter {
  createAccount(account: AccountRecord): Promise<void>;
  getAccountByKeyHash(apiKeyHash: string): Promise<AccountRecord | null>;

  createEmail(email: EmailRecord): Promise<void>;
  getEmailById(id: string): Promise<EmailRecord | null>;
  listEmailsByAccount(accountId: string, limit?: number): Promise<EmailRecord[]>;
  updateEmailStats(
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
  ): Promise<void>;
  recordEmailOpenCounters(
    emailId: string,
    opts: { isHuman: boolean; isProxyPrefetch: boolean; nowMs: number }
  ): Promise<EmailRecord | null>;
  recordEmailClickCounters(
    emailId: string,
    opts: { isHuman: boolean }
  ): Promise<EmailRecord | null>;
  claimHotInterest(emailId: string): Promise<boolean>;
  claimUnopenedTimeout(emailId: string): Promise<boolean>;
  findDueUnopenedEmails(nowMs: number, limit?: number): Promise<EmailRecord[]>;

  createLink(link: LinkRecord): Promise<void>;
  getLinkById(id: string): Promise<LinkRecord | null>;
  listLinksByEmail(emailId: string): Promise<LinkRecord[]>;
  incrementLinkClickCount(id: string): Promise<void>;

  createEvent(event: EventRecord): Promise<void>;
  listEvents(options: ListEventsOptions): Promise<EventRecord[]>;
  countRecentHumanOpens(emailId: string, sinceMs: number): Promise<number>;
  countRecentDistinctClickedLinksByIp(
    emailId: string,
    ipHash: string,
    sinceMs: number
  ): Promise<number>;

  createAlertTarget(target: AlertTargetRecord, maxTargets?: number): Promise<void>;
  getAlertTargetById(id: string, accountId: string): Promise<AlertTargetRecord | null>;
  verifyAlertTargetByTokenHash(
    tokenHash: string,
    nowMs: number
  ): Promise<AlertTargetRecord | null>;
  updateAlertTargetHealth(
    id: string,
    patch: {
      consecutive_failures: number;
      enabled?: number;
      last_error: string | null;
      last_delivered_at?: number | null;
    }
  ): Promise<void>;
  disableAlertTargetById(id: string, accountId?: string): Promise<boolean>;
  listAlertTargets(accountId: string): Promise<AlertTargetRecord[]>;
  deleteAlertTarget(id: string, accountId: string): Promise<boolean>;
}
