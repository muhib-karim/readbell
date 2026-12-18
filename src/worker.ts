import type {
  D1Database,
  ExecutionContext,
  ScheduledController,
} from '@cloudflare/workers-types';
import { createApp, denyHostedEgress } from './app.js';
import { brandedRoot, brandedSiteResponse } from './core/branded-site.js';
import { processUnopenedTimeouts } from './core/triggers.js';
import { D1Adapter } from './db/d1.js';
import { D1BillingStore } from './db/billing.js';
import { createStripeBilling } from './core/stripe-billing.js';
import { createHostedPublicPolicy, type EdgeRateLimiter } from './core/hosted.js';

export interface Env {
  DB: D1Database;
  PUBLIC_BASE_URL?: string;
  CRON_SECRET?: string;
  READBELL_REGISTRATION_TOKEN?: string;
  READBELL_PUBLIC_SIGNUP?: string;
  READBELL_RATE_LIMITER?: EdgeRateLimiter;
  READBELL_BURST_LIMITER?: EdgeRateLimiter;
  READBELL_WEBHOOK_BINDINGS?: string;
  READBELL_CLICK_ORIGINS?: string;
  READBELL_STRIPE_MODE?: 'test' | 'live';
  READBELL_STRIPE_PRICE_ID?: string;
  READBELL_STRIPE_PAYMENT_LINK_ID?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
}

function managedPolicy(env: Env, storage: D1Adapter) {
  if (env.READBELL_PUBLIC_SIGNUP !== 'true') return undefined;
  return createHostedPublicPolicy({ storage, planFor: (id) => storage.getHostedPlan(id), limiter: env.READBELL_RATE_LIMITER, burstLimiter: env.READBELL_BURST_LIMITER, webhookBindings: env.READBELL_WEBHOOK_BINDINGS, clickOrigins: env.READBELL_CLICK_ORIGINS });
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.origin === 'https://readbell.muhibkarim.me'
      && url.pathname === '/mcp/.well-known/glama.json' && url.search === '') {
      // Public Glama ownership proof, kept at this endpoint for re-verification.
      return new Response("{\n  \"$schema\": \"https://glama.ai/mcp/schemas/connector.json\",\n  \"claim\": \"glama_claim_RbT__YVfRKQ1APgARI4ZaU0aRQrYxcIH\"\n}\n", {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    const page = brandedSiteResponse(request);
    if (page) return page;
    const storage = new D1Adapter(env.DB, true, env.READBELL_STRIPE_MODE === 'test');
    const mode = env.READBELL_STRIPE_MODE;
    const billing = (mode === 'test' || mode === 'live') ? createStripeBilling({
      apiKey: env.STRIPE_SECRET_KEY ?? '', webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? '',
      priceId: env.READBELL_STRIPE_PRICE_ID ?? '', paymentLinkId: env.READBELL_STRIPE_PAYMENT_LINK_ID ?? '', live: mode === 'live',
    }, new D1BillingStore(env.DB)) : undefined;
    const app = createApp({
      storage,
      baseUrl: env.PUBLIC_BASE_URL,
      cronSecret: env.CRON_SECRET,
      hosted: { registrationToken: env.READBELL_REGISTRATION_TOKEN, publicPolicy: managedPolicy(env, storage), billing },
    });
    const response = await app.fetch(request, env, ctx);
    if (!brandedRoot(request)) return response;
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'no-store');
    headers.append('Vary', 'Accept');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    const storage = new D1Adapter(env.DB, true, env.READBELL_STRIPE_MODE === 'test');
    ctx.waitUntil(
      (async () => {
        const now = Date.now();
        await storage.purgeHostedData(now);
        await processUnopenedTimeouts(storage, now, managedPolicy(env, storage)?.deliver ?? denyHostedEgress);
      })()
    );
  },
};
