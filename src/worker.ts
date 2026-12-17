import type {
  D1Database,
  ExecutionContext,
  ScheduledController,
} from '@cloudflare/workers-types';
import { createApp, denyHostedEgress } from './app.js';
import { processUnopenedTimeouts } from './core/triggers.js';
import { D1Adapter } from './db/d1.js';
import { createHostedPublicPolicy, type EdgeRateLimiter } from './core/hosted.js';

export interface Env {
  DB: D1Database;
  PUBLIC_BASE_URL?: string;
  CRON_SECRET?: string;
  READBELL_REGISTRATION_TOKEN?: string;
  READBELL_PUBLIC_SIGNUP?: string;
  READBELL_RATE_LIMITER?: EdgeRateLimiter;
  READBELL_WEBHOOK_BINDINGS?: string;
  READBELL_CLICK_ORIGINS?: string;
}

function managedPolicy(env: Env, storage: D1Adapter) {
  if (env.READBELL_PUBLIC_SIGNUP !== 'true') return undefined;
  return createHostedPublicPolicy({ storage, limiter: env.READBELL_RATE_LIMITER, webhookBindings: env.READBELL_WEBHOOK_BINDINGS, clickOrigins: env.READBELL_CLICK_ORIGINS });
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const storage = new D1Adapter(env.DB, true);
    const app = createApp({
      storage,
      baseUrl: env.PUBLIC_BASE_URL,
      cronSecret: env.CRON_SECRET,
      hosted: { registrationToken: env.READBELL_REGISTRATION_TOKEN, publicPolicy: managedPolicy(env, storage) },
    });
    return app.fetch(request, env, ctx);
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    const storage = new D1Adapter(env.DB, true);
    ctx.waitUntil(
      (async () => {
        const now = Date.now();
        await storage.purgeHostedData(now);
        await processUnopenedTimeouts(storage, now, managedPolicy(env, storage)?.deliver ?? denyHostedEgress);
      })()
    );
  },
};
