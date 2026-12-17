import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { processUnopenedTimeouts } from './core/triggers.js';
import { SqliteAdapter } from './db/sqlite.js';

const port = Number(process.env.PORT ?? '8787');
const dataDir = resolve(process.env.DATA_DIR ?? './data');
mkdirSync(dataDir, { recursive: true });

const dbPath = resolve(dataDir, 'readbell.db');
const storage = new SqliteAdapter(dbPath);

const app = createApp({
  storage,
  baseUrl: process.env.PUBLIC_BASE_URL,
  cronSecret: process.env.CRON_SECRET,
  allowLocalWebhooks: process.env.ALLOW_LOCAL_WEBHOOKS === 'true',
});

const server = serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`Readbell listening on http://127.0.0.1:${info.port}`);
  }
);

const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const sweepTimer = setInterval(() => {
  processUnopenedTimeouts(storage, Date.now(), fetch).catch((err) => {
    console.error('Readbell timeout sweep failed:', err);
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
