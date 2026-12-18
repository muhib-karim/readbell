import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createHostedPublicPolicy } from '../src/core/hosted.js';
import { SqliteAdapter } from '../src/db/sqlite.js';

const CALLBACK = 'https://callbacks.example.test/notifications';
const NOW = new Date('2026-12-18T00:00:00Z');
const FAKE_SECRET = 'fixture-not-a-credential-at-least-32-characters';

function quotaStore() {
  const counts = new Map<string,number>();
  return { reserveHostedQuota: vi.fn(async (scope:string, day:number, max:number) => {
    const key = `${scope}:${day}`;
    const count = counts.get(key) ?? 0;
    if (count >= max) return false;
    counts.set(key, count + 1);
    return true;
  }) };
}
function binding(account: string) {
  return JSON.stringify({ [account]: [{url:CALLBACK, signingSecret:FAKE_SECRET}] });
}

describe('bounded public hosting', () => {
  let storage: SqliteAdapter;
  beforeEach(() => { storage = new SqliteAdapter(':memory:'); vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { storage.close(); vi.useRealTimers(); });

  const mode = (extra: Partial<Parameters<typeof createHostedPublicPolicy>[0]> = {}) => createHostedPublicPolicy({
    storage: quotaStore(), limiter: {limit: async () => ({success:true})}, ...extra,
  });
  const makeApp = (policy = mode()) => createApp({storage, hosted:{publicPolicy:policy}});
  const call = (app: ReturnType<typeof createApp>, path: string, body: unknown, key?: string) => app.request(path, {
    method:'POST', headers:{'Content-Type':'application/json', ...(key?{Authorization:`Bearer ${key}`}:{})}, body:JSON.stringify(body),
  });
  const obtain = async (app: ReturnType<typeof createApp>) => {
    const r = await call(app,'/v1/register',{}); expect(r.status).toBe(201);
    return await r.json() as {account_id:string,api_key:string};
  };

  it('fails closed when the edge binding is absent and denies signup above the global cap', async () => {
    const unconfigured = makeApp(mode({limiter: undefined}));
    expect((await call(unconfigured,'/v1/register',{})).status).toBe(429);
    const app = makeApp();
    for (let n=0;n<24;n++) await obtain(app);
    expect((await call(app,'/v1/register',{})).status).toBe(429);
    const rpc = await call(app,'/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'readbell_register'}});
    expect((await rpc.json() as any).result.isError).toBe(true);
  });

  it('limits tracked writes, retains no mail metadata and rewrites only operator-approved destinations', async () => {
    const store = quotaStore();
    const app = makeApp(mode({ storage:store }));
    const a = await obtain(app), b = await obtain(app);
    expect((await call(app,'/v1/track',{text:'example'})).status).toBe(401);
    expect((await call(app,'/v1/track',{text:'x'.repeat(110_000)},a.api_key)).status).toBe(413);
    for (let i=0;i<24;i++) {
      const response = await call(app,'/v1/track',{html:'<a href="https://example.test/test">example</a>', recipient_hint:'fake identifier',subject:'fixture'},a.api_key);
      expect(response.status).toBe(201);
      if (i===0) {
        const row=await response.json() as {email_id:string,tracked_links:unknown[]};
        expect(row.tracked_links).toEqual([]);
        const stored=await storage.getEmailById(row.email_id);
        expect(stored).toMatchObject({recipient_hint:null,subject:null,provider_hint:null});
        expect((await app.request('/v1/emails/'+row.email_id,{headers:{Authorization:`Bearer ${b.api_key}`}})).status).toBe(404);
      }
    }
    expect((await call(app,'/v1/track',{text:'example'},a.api_key)).status).toBe(429);
    expect((await call(app,'/v1/track',{text:'example'},b.api_key)).status).toBe(201);
    const originPolicy=mode({clickOrigins:JSON.stringify({[a.account_id]:['https://links.example.test']})});
    const allowed=new URL('https://links.example.test/index');
    expect(originPolicy.allowClick(a.account_id,allowed)).toBe(true);
    expect(originPolicy.allowClick(b.account_id,allowed)).toBe(false);
  });

  it('only accepts configured account destinations and signs fixed HTTPS delivery without following redirects', async () => {
    const fakeFetch=vi.fn(async (_url:string|URL|Request,init?:RequestInit) => {
      expect(init?.redirect).toBe('error');
      expect(new Headers(init?.headers).get('X-Readbell-Signature')).toMatch(/^sha256=[0-9a-f]{64}$/);
      return new Response(null,{status:302});
    });
    const app = makeApp();
    const a=await obtain(app), b=await obtain(app);
    const policy=mode({webhookBindings:binding(a.account_id),fetcher:fakeFetch});
    const active=makeApp(policy);
    const payload={channel:'webhook',destination:CALLBACK};
    expect((await call(active,'/v1/alerts',payload,b.api_key)).status).toBe(403);
    expect((await call(active,'/v1/alerts',{...payload,secret:'must not be stored'},a.api_key)).status).toBe(403);
    expect((await call(active,'/v1/alerts',payload,a.api_key)).status).toBe(201);
    expect((await storage.listAlertTargets(a.account_id))[0]?.secret).toBeNull();
    const init=(id:string):RequestInit=>({method:'POST',headers:{'X-Readbell-Timestamp':'1'},body:JSON.stringify({account_id:id})});
    await expect(policy.deliver(CALLBACK,init(b.account_id))).rejects.toThrow('Callback delivery blocked');
    expect(fakeFetch).not.toHaveBeenCalled();
    expect((await policy.deliver(CALLBACK,init(a.account_id))).ok).toBe(false);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });

  it('routes signup to limiter and api/pixel/webhook traffic to burstLimiter when configured', async () => {
    const signupCalls: string[] = [];
    const burstCalls: string[] = [];
    const policy = mode({
      limiter: { limit: async ({ key }) => { signupCalls.push(key); return { success: true }; } },
      burstLimiter: { limit: async ({ key }) => { burstCalls.push(key); return { success: true }; } },
    });
    expect(await policy.edge('1.2.3.4', 'signup')).toBe(true);
    expect(await policy.edge('1.2.3.4', 'api')).toBe(true);
    expect(await policy.edge('1.2.3.4', 'pixel')).toBe(true);
    expect(await policy.edge('1.2.3.4', 'webhook')).toBe(true);
    expect(signupCalls).toEqual(['signup:1.2.3.4']);
    expect(burstCalls).toEqual(['api:1.2.3.4', 'pixel:1.2.3.4', 'webhook:1.2.3.4']);

    const failClosed = mode({ limiter: undefined, burstLimiter: undefined });
    expect(await failClosed.edge('1.2.3.4', 'api')).toBe(false);
    expect(await failClosed.edge('1.2.3.4', 'webhook')).toBe(false);
  });
});
