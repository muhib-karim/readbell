import type {
  D1Database,
  ExecutionContext,
  ScheduledController,
} from '@cloudflare/workers-types';
import { createApp } from './app.js';
import { processUnopenedTimeouts } from './core/triggers.js';
import { D1Adapter } from './db/d1.js';

export interface Env {
  DB: D1Database;
  PUBLIC_BASE_URL?: string;
  CRON_SECRET?: string;
  ALLOW_LOCAL_WEBHOOKS?: string;
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const storage = new D1Adapter(env.DB);
    const app = createApp({
      storage,
      baseUrl: env.PUBLIC_BASE_URL,
      cronSecret: env.CRON_SECRET,
      allowLocalWebhooks: env.ALLOW_LOCAL_WEBHOOKS === 'true',
    });
    return app.fetch(request, env, ctx);
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    const storage = new D1Adapter(env.DB);
    ctx.waitUntil(
      processUnopenedTimeouts(storage, Date.now(), fetch).then(() => undefined)
    );
  },
};
