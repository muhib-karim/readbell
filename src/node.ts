import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { randomId } from './core/crypto.js';
import { createHttpEmailTransport } from './core/email-transport.js';
import { processUnopenedTimeouts } from './core/triggers.js';
import { SqliteAdapter } from './db/sqlite.js';
import { createNodeSmtpTransport } from './node-smtp.js';

const cliArgs = new Set(process.argv.slice(1));
if (cliArgs.has('--version') || cliArgs.has('-v')) {
  console.log('readBell v0.2.1');
  process.exit(0);
}
if (cliArgs.has('--help') || cliArgs.has('-h')) {
  console.log(`readBell v0.2.1 — Email-agnostic read receipts, bot filtering, alerts & Live Console (MCP + REST)

Usage:
  readbell [--version | -v] [--help | -h]

Environment variables:
  PORT                      HTTP port to bind (default: 8787)
  DATA_DIR                  SQLite storage directory (default: ./data)
  PUBLIC_BASE_URL           External base URL for pixels, links & alert actions
  SMTP_HOST                 SMTP host for outbound email alerts
  SMTP_PORT                 SMTP port (default: 587)
  SMTP_SECURE               Use implicit TLS ("true" | "false")
  SMTP_ALLOW_INSECURE_AUTH  Allow SMTP auth without TLS ("true" | "false")
  SMTP_USER / SMTP_PASS     Optional SMTP auth credentials
  SMTP_FROM                 Sender address for alert emails
  EMAIL_PROVIDER            HTTP email provider (e.g., resend)
  EMAIL_API_KEY             API key for HTTP email provider
  EMAIL_FROM                Sender address for HTTP email provider
  CRON_SECRET               Optional secret protecting POST /v1/cron/check-timeouts
  READBELL_ACTION_SECRET    Optional HMAC secret for signed mute/unsubscribe links
  ALLOW_LOCAL_WEBHOOKS      Allow localhost/private webhooks in dev ("true" | "false")`);
  process.exit(0);
}

const port = Number(process.env.PORT ?? '8787');
const dataDir = resolve(process.env.DATA_DIR ?? './data');
mkdirSync(dataDir, { recursive: true });

const dbPath = resolve(dataDir, 'readbell.db');
const storage = new SqliteAdapter(dbPath);

function resolvePersistentActionSecret(): string {
  const configured =
    process.env.READBELL_ACTION_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  if (configured) return configured;
  const secretPath = resolve(dataDir, '.action-secret');
  if (existsSync(secretPath)) {
    const existing = readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 16) return existing;
  }
  const generated = randomId('act', 24);
  writeFileSync(secretPath, generated, { mode: 0o600 });
  return generated;
}

function resolveNodeEmailTransport() {
  const smtpHost = process.env.SMTP_HOST?.trim();
  if (smtpHost) {
    return createNodeSmtpTransport({
      host: smtpHost,
      port: Number(process.env.SMTP_PORT ?? '587'),
      secure: process.env.SMTP_SECURE === 'true',
      allowInsecureAuth: process.env.SMTP_ALLOW_INSECURE_AUTH === 'true',
      username: process.env.SMTP_USER?.trim() || undefined,
      password: process.env.SMTP_PASS?.trim() || undefined,
      from:
        process.env.SMTP_FROM?.trim() ||
        process.env.EMAIL_FROM?.trim() ||
        'readBell Alerts <alerts@readbell.local>',
    });
  }
  return createHttpEmailTransport({
    provider: process.env.EMAIL_PROVIDER,
    apiKey: process.env.EMAIL_API_KEY,
    from: process.env.EMAIL_FROM,
  });
}

const actionSecret = resolvePersistentActionSecret();
const emailTransport = resolveNodeEmailTransport();
const baseUrl = process.env.PUBLIC_BASE_URL?.trim() || undefined;

if (emailTransport && !baseUrl) {
  console.warn(
    'readBell: email transport is configured without PUBLIC_BASE_URL; verification, mute, and unsubscribe links require PUBLIC_BASE_URL.'
  );
}

const app = createApp({
  storage,
  baseUrl,
  cronSecret: process.env.CRON_SECRET,
  actionSecret,
  emailTransport,
  allowLocalWebhooks: process.env.ALLOW_LOCAL_WEBHOOKS === 'true',
});

const server = serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`readBell listening on http://127.0.0.1:${info.port}`);
  }
);

const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const sweepTimer = setInterval(() => {
  processUnopenedTimeouts(storage, Date.now(), {
    fetcher: fetch,
    emailTransport,
    actionSecret,
    baseUrl,
  }).catch((err) => {
    console.error('readBell timeout sweep failed:', err);
  });
}, SWEEP_INTERVAL_MS);
sweepTimer.unref();

function shutdown() {
  clearInterval(sweepTimer);
  server.close(() => {
    storage.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
