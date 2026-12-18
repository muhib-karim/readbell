import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, HOSTED_REGISTRATION_HEADER } from '../src/app.js';
import { dispatchAlert } from '../src/core/alerts.js';
import { SqliteAdapter } from '../src/db/sqlite.js';
import type { AlertPayload, AlertTargetRecord } from '../src/types.js';

const INVITATION = 'test-only-preview-invitation-long-enough';
const ROOT = 'https://readbell.example.test';
const SAMPLE_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

describe('Readbell hosted preview policies', () => {
  let storage: SqliteAdapter;
  let app: ReturnType<typeof createApp>;
  const network = vi.fn(async () => new Response('test response'));

  beforeEach(() => {
    storage = new SqliteAdapter(':memory:');
    network.mockClear();
    app = createApp({ storage, baseUrl: ROOT, hosted: { registrationToken: INVITATION }, fetcher: network });
  });
  afterEach(() => storage.close());

  function post(path: string, body: unknown, headers: Record<string,string> = {}) {
    return app.request(path, { method: 'POST', headers: { 'Content-Type':'application/json', ...headers }, body: JSON.stringify(body) });
  }
  function mcp(method: string, args: Record<string,unknown> = {}, headers: Record<string,string> = {}) {
    return post('/mcp', { jsonrpc: '2.0', id: 1, method:'tools/call', params:{name:method, arguments:args} }, headers);
  }
  function invitation() { return { [HOSTED_REGISTRATION_HEADER]: INVITATION }; }
  function bearer(key: string) { return { Authorization: `Bearer ${key}` }; }
  async function createAccount() {
    const r = await post('/v1/register', { label: 'fixture' }, invitation());
    expect(r.status).toBe(201);
    return (await r.json() as {api_key:string}).api_key;
  }

  it('closes registration without configuration, requires invitation on both protocols, and still serves discovery', async () => {
    const closed = createApp({ storage, baseUrl: ROOT, hosted: {} });
    expect((await closed.request('/v1/register', { method:'POST' })).status).toBe(403);
    expect((await post('/v1/register', {})).status).toBe(401);
    expect((await post('/v1/register', {}, {[HOSTED_REGISTRATION_HEADER]:'invalid'})).status).toBe(401);
    expect((await (await mcp('readbell_register')).json() as any).result.isError).toBe(true);
    const permitted = await (await mcp('readbell_register', {label:'test'}, invitation())).json() as any;
    expect(permitted.result.structuredContent.api_key).toMatch(/^rb_live_/);
    expect(await (await app.request('/health')).json()).toMatchObject({ok:true, service:'readBell'});
    expect(await (await app.request('/llms.txt')).text()).toContain('alerts are disabled');
    expect(await (await app.request('/mcp')).json()).toMatchObject({registration:'invite_only', outbound_alerts:false});
  });

  it('rejects unauthenticated data writes and does not allow one account to read or update another account', async () => {
    const a = await createAccount(), b = await createAccount();
    expect((await post('/v1/track', {text:'hello'})).status).toBe(401);
    expect((await post('/v1/cron/check-timeouts', {})).status).toBe(401);
    expect((await (await mcp('readbell_wrap_email',{text:'hello'})).json() as any).result.isError).toBe(true);
    const tracked = await post('/v1/track', {text:'hello', subject:'fixture', track_clicks:false}, bearer(a));
    expect(tracked.status).toBe(201);
    const id = (await tracked.json() as {email_id:string}).email_id;
    expect((await app.request('/v1/emails/'+id,{headers:bearer(b)})).status).toBe(404);
    expect((await post('/v1/emails/'+id+'/replied',{},bearer(b))).status).toBe(404);
    expect((await (await mcp('readbell_get_email_status',{email_id:id},bearer(b))).json() as any).result.isError).toBe(true);
    expect((await (await mcp('readbell_get_email_status',{email_id:id,api_key:a})).json() as any).result.isError).toBe(true);
    const own = await (await mcp('readbell_get_email_status',{email_id:id},bearer(a))).json() as any;
    expect(own.result.isError).not.toBe(true);
    const gif = await app.request('/p/'+id+'.gif',{headers:{'User-Agent':SAMPLE_UA}});
    expect(gif.headers.get('content-type')).toBe('image/gif');
    expect(network).not.toHaveBeenCalled();
  });

  it('does not permit adding any outbound alert from an authenticated hosted account', async () => {
    const key = await createAccount();
    const payload = {channel:'webhook', destination:'https://example.test/events'};
    expect((await post('/v1/alerts',payload,bearer(key))).status).toBe(403);
    const result = await (await mcp('readbell_configure_alerts',{...payload, action:'add'},bearer(key))).json() as any;
    expect(result.result.isError).toBe(true);
    expect(network).not.toHaveBeenCalled();
  });
});

it('passes redirect:error to all ordinary callback delivery channels', async () => {
  const destinations: Record<Exclude<AlertTargetRecord['channel'], 'email'>, string> = {
    webhook:'https://example.test/events', ntfy:'https://example.test/topic',
    discord:'https://example.test/events', slack:'https://example.test/events', telegram:'123:fixture:456',
  };
  const payload: AlertPayload = {
    event:'email.opened', event_id:'fixture', email_id:'fixture', account_id:'fixture',
    occurred_at:new Date(0).toISOString(), classification:'human_likely', confidence:'high', device:'desktop',
    via:'test', reason:'ordinary fixture', recipient_hint:null, subject:null, provider_hint:null,
    human_open_count:1, total_open_count:1, click_count:0, target_url:null,
  };
  for (const channel of Object.keys(destinations) as Array<keyof typeof destinations>) {
    const target: AlertTargetRecord = {
      id:'fixture', account_id:'fixture', channel, destination:destinations[channel], secret:null,
      human_only:0, enabled:1, events_json:'["*"]', created_at:0,
      verified:1, verification_token_hash:null, verification_expires_at:null,
      cooldown_minutes:15, consecutive_failures:0, last_error:null, last_delivered_at:null,
    };
    const callback = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      return new Response('ok');
    });
    expect(await dispatchAlert(target,payload,callback)).toMatchObject({ok:true});
    expect(callback).toHaveBeenCalledTimes(1);
  }
});
