import {DatabaseSync, type SQLInputValue} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import type {D1Database} from '@cloudflare/workers-types';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createApp} from '../src/app.js';
import {createStripeBilling, verifyStripeSignature} from '../src/core/stripe-billing.js';
import {hmacSha256Hex, sha256Hex} from '../src/core/crypto.js';
import {createHostedPublicPolicy, HOSTED_PLAN_LIMITS} from '../src/core/hosted.js';
import {D1BillingStore} from '../src/db/billing.js';
import {D1Adapter} from '../src/db/d1.js';

const fixture = {
  apiKey:['rk','test',randomBytes(24).toString('hex')].join('_'),
  webhookSecret:['whsec',randomBytes(24).toString('hex')].join('_'),
  priceId:'price_fixture_readbell', paymentLinkId:'plink_fixture_readbell', live:false,
};
const paid = 'cs_test_fixtureCheckout123456789';
const customer = 'cus_fixture';
const subscription = 'sub_fixture';
const keyA = 'rb_live_'+'a'.repeat(64);
const keyB = 'rb_live_'+'b'.repeat(64);
const date = Date.now();
const enc = new TextEncoder();

function bindD1(db: DatabaseSync): D1Database {
  function method(sql: string, params: SQLInputValue[] = []) {
    const stmt = db.prepare(sql);
    return {
      bind: (...more: SQLInputValue[]) => method(sql, more),
      run: () => ({success:true,meta:{changes:Number(stmt.run(...params).changes)}}),
      first: () => stmt.get(...params) ?? null,
      all: () => ({success:true, results:stmt.all(...params)}),
    };
  }
  return {prepare:method,batch:async (list: {run:()=>unknown}[])=>{
    db.exec('BEGIN');
    try { const results=list.map(row=>row.run()); db.exec('COMMIT'); return results; }
    catch(e){db.exec('ROLLBACK');throw e;}
  }} as unknown as D1Database;
}

async function signed(body: string, time = date) {
  const timestamp = Math.floor(time/1000);
  const sig = await hmacSha256Hex(fixture.webhookSecret, `${timestamp}.${body}`);
  return `t=${timestamp},v1=${sig}`;
}

describe('hosted Stripe subscription fulfillment', () => {
  let db:DatabaseSync; let now:number; let billingStore:D1BillingStore; let adapter:D1Adapter;
  let currentStatus:string; let failedInvoice:boolean; let itemPrice:string; let checkoutPaid:boolean; let paymentLink:string;
  let sessionCurrency:string; let sessionSubtotal:number; let currencyConversion:Record<string,unknown>|undefined;
  let chargeRefunded:boolean; let chargeAmountRefunded:number; let latestInvoiceId:string;
  const price = () => ({id:itemPrice,currency:'usd',unit_amount:500,recurring:{interval:'month',interval_count:1}});
  const items = () => ({has_more:false,data:[{quantity:1,price:price()}]});
  const current = () => ({id:subscription,customer,status:currentStatus,livemode:false,created:Math.floor(date/1000),items:items(),
    latest_invoice:{id:latestInvoiceId,status:failedInvoice?'open':'paid',paid:!failedInvoice,attempt_count:1}});
  const provider = vi.fn(async (input: RequestInfo | URL) => {
    const url=new URL(String(input)); expect(url.origin).toBe('https://api.stripe.com');
    if (url.pathname===`/v1/checkout/sessions/${paid}`) return Response.json({id:paid,payment_link:paymentLink,livemode:false,
      mode:'subscription',currency:sessionCurrency,amount_subtotal:sessionSubtotal,
      ...(currencyConversion?{currency_conversion:currencyConversion}:{}),
      line_items:items(),status:'complete',payment_status:checkoutPaid?'paid':'unpaid',
      created:Math.floor(date/1000),subscription:current(),customer});
    if (url.pathname===`/v1/subscriptions/${subscription}`) return Response.json(current());
    if (url.pathname===`/v1/charges/ch_fixture`) return Response.json({id:'ch_fixture',refunded:chargeRefunded,amount:500,amount_refunded:chargeAmountRefunded,invoice:'in_fixture'});
    if (url.pathname===`/v1/invoices/in_fixture`) return Response.json({id:'in_fixture',subscription});
    return new Response(null,{status:404});
  });
  const client = () => createStripeBilling(fixture,billingStore,{fetcher:provider,now:()=>now})!;
  const claim = (key = keyA) => new Request('https://readbell.example.test/v1/billing/claim',{method:'POST',body:JSON.stringify({session_id:paid,api_key:key})});
  async function webhook(type:string,id:string,data:Record<string,unknown>) {
    const body=JSON.stringify({type,id,livemode:false,data:{object:data}});
    return new Request('https://readbell.example.test/v1/webhooks/stripe',{method:'POST',headers:{'Stripe-Signature':await signed(body,now)},body});
  }
  beforeEach(()=>{
    now=date; currentStatus='active'; failedInvoice=false; itemPrice=fixture.priceId; paymentLink=fixture.paymentLinkId; checkoutPaid=true;
    sessionCurrency='usd'; sessionSubtotal=500; currencyConversion=undefined;
    chargeRefunded=false; chargeAmountRefunded=0; latestInvoiceId='in_fixture'; provider.mockClear();
    db=new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys=ON');
    for (const path of ['0001_init.sql','0002_hosted_controls.sql','0003_pro_billing.sql','0004_notifications_and_tracking.sql','0005_atomic_and_proxy_tracking.sql']) db.exec(readFileSync(new URL(`../migrations/${path}`,import.meta.url),'utf8'));
    const d1=bindD1(db); billingStore=new D1BillingStore(d1); adapter=new D1Adapter(d1,true,true);
  });
  afterEach(()=>db.close());

  it('uses the configured Stripe origin once and refuses every redirect without following it', async()=>{
    const target = 'https://unexpected-redirect.example.invalid/capture';
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response());
    const billing = createStripeBilling(fixture,billingStore,{fetcher,now:()=>now})!;
    for (const status of [300,301,302,303,304,305,306,307,308,399]) {
      fetcher.mockReset().mockResolvedValueOnce(new Response(null,{status,headers:{location:target}}));
      await expect(billing.claim(claim())).rejects.toMatchObject({status:503,code:'billing_verification_unavailable'});
      expect(fetcher).toHaveBeenCalledTimes(1);
      const [input,init] = fetcher.mock.calls[0]!;
      expect(new URL(String(input)).origin).toBe('https://api.stripe.com');
      expect(init?.method).toBe('GET');
      expect(init?.redirect).toBe('manual');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
    fetcher.mockReset().mockResolvedValueOnce(new Response(null,{status:303,headers:{location:target}}));
    const event = await webhook('checkout.session.completed','evt_redirect_fixture',{id:paid});
    await expect(billing.webhook(event)).rejects.toMatchObject({status:503,code:'billing_verification_unavailable'});
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await billingStore.hasEvent('evt_redirect_fixture')).toBe(false);
  });

  it('verifies the exact signed bytes, rejects changed bytes, replay timestamps and missing signatures', async()=>{
    const payload=JSON.stringify({message:'synthetic ü'});
    const signature=await signed(payload);
    await expect(verifyStripeSignature(enc.encode(payload),signature,fixture.webhookSecret,date)).resolves.toBeUndefined();
    for (const [raw,header,clock] of [[payload+' ',signature,date],[payload,signature,date+301_000],[payload,undefined,date]] as const)
      await expect(verifyStripeSignature(enc.encode(raw),header,fixture.webhookSecret,clock)).rejects.toMatchObject({status:400});
    const app=createApp({storage:adapter,hosted:{billing:client()}});
    expect((await app.request('/v1/webhooks/stripe',{method:'POST',body:'{}'})).status).toBe(400);
    const signedRequest=await webhook('checkout.session.completed','evt_via_app',{id:paid});
    expect((await app.request(signedRequest)).status).toBe(200);
    expect(await billingStore.hasEvent('evt_via_app')).toBe(true);
  });

  it('processes signed events idempotently and activates only once with a browser-owned key', async()=>{
    const billing=client();
    await billing.webhook(await webhook('checkout.session.completed','evt_completed',{id:paid}));
    await billing.webhook(await webhook('checkout.session.completed','evt_completed',{id:paid}));
    expect(provider).toHaveBeenCalledTimes(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()?.n).toBe(0);
    const first=await billing.claim(claim());
    expect(first.plan).toBe('pro');
    expect(await billing.claim(claim())).toEqual(first);
    await expect(billing.claim(claim(keyB))).rejects.toMatchObject({code:'checkout_already_claimed'});
    expect(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()?.n).toBe(1);
    const claimRow=db.prepare('SELECT * FROM pro_checkout_claims').get();
    expect(JSON.stringify(claimRow)).not.toContain(paid);
    expect(JSON.stringify(claimRow)).not.toContain(keyA);
    expect(await adapter.getHostedPlan(first.account_id)).toBe('pro');
    const live = new D1Adapter(bindD1(db), true);
    expect(await live.getHostedPlan(first.account_id)).toBe('free');
    expect(await live.getAccountByKeyHash(await sha256Hex(keyA))).toBeNull();
  });

  it('refuses wrong product, foreign Payment Link, unpaid checkout and expired claims',async()=>{
    const billing=client();
    itemPrice='price_wrong';
    await expect(billing.claim(claim())).rejects.toMatchObject({status:409});
    itemPrice=fixture.priceId; paymentLink='plink_other';
    await expect(billing.claim(claim())).rejects.toMatchObject({status:409});
    paymentLink=fixture.paymentLinkId; checkoutPaid=false;
    await expect(billing.claim(claim())).rejects.toMatchObject({status:409});
    checkoutPaid=true;now+=24*3600_000+3000;
    await expect(billing.claim(claim())).rejects.toMatchObject({status:409});
    expect(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()?.n).toBe(0);
  });

  it('downgrades on current payment failure, restores after payment and downgrades on cancellation',async()=>{
    const billing=client(); const {account_id:id}=await billing.claim(claim());
    failedInvoice=true;now+=1000;
    await billing.webhook(await webhook('invoice.payment_failed','evt_failed',{parent:{subscription_details:{subscription}}}));
    expect(await adapter.getHostedPlan(id)).toBe('free');
    failedInvoice=false;now+=1000;
    await billing.webhook(await webhook('invoice.paid','evt_recovered',{subscription}));
    expect(await adapter.getHostedPlan(id)).toBe('pro');
    currentStatus='canceled';now+=1000;
    await billing.webhook(await webhook('customer.subscription.deleted','evt_canceled',{id:subscription}));
    expect(await adapter.getHostedPlan(id)).toBe('free');
    await expect(billing.claim(claim())).rejects.toMatchObject({status:409});
  });

  it('applies the current stored plan to quotas without resetting the account counter', async()=>{
    const billing=client(); const {account_id:id}=await billing.claim(claim());
    const policy=createHostedPublicPolicy({storage:adapter,planFor:x=>adapter.getHostedPlan(x)});
    for(let i=0;i<HOSTED_PLAN_LIMITS.free.track + 1;i++) { expect(await policy.reserve('track',id)).toBe(true); }
    for(let i=0;i<HOSTED_PLAN_LIMITS.free.track;i++) { expect(await policy.reserve('track','free-fixture')).toBe(true); }
    expect(await policy.reserve('track','free-fixture')).toBe(false);
    for(let i=0;i<HOSTED_PLAN_LIMITS.free.event + 1;i++) { expect(await policy.reserve('event',id)).toBe(true); }
    for(let i=0;i<HOSTED_PLAN_LIMITS.free.event;i++) { expect(await policy.reserve('event','free-fixture')).toBe(true); }
    expect(await policy.reserve('event','free-fixture')).toBe(false);
    currentStatus='unpaid';now+=1000;
    await billing.webhook(await webhook('customer.subscription.updated','evt_unpaid',{id:subscription}));
    expect(await policy.reserve('track',id)).toBe(false);
  });

  it('activates Adaptive Pricing local-currency checkouts backed by USD 500 conversion and rejects unbacked currencies', async () => {
    const billing = client();
    sessionCurrency = 'aud';
    sessionSubtotal = 785;
    currencyConversion = undefined;
    await expect(billing.claim(claim())).rejects.toMatchObject({ status: 409 });

    currencyConversion = { source_currency: 'eur', amount_subtotal: 500 };
    await expect(billing.claim(claim())).rejects.toMatchObject({ status: 409 });

    currencyConversion = { source_currency: 'usd', amount_subtotal: 400 };
    await expect(billing.claim(claim())).rejects.toMatchObject({ status: 409 });

    currencyConversion = { source_currency: 'usd', amount_subtotal: 500 };
    const activated = await billing.claim(claim());
    expect(activated.plan).toBe('pro');
    expect(await adapter.getHostedPlan(activated.account_id)).toBe('pro');
  });

  it('accepts signed Stripe webhooks above 100 KB up to 512 KB and serves styled /billing/complete assets', async () => {
    const policy = createHostedPublicPolicy({
      storage: adapter,
      limiter: { limit: async () => ({ success: false }) },
      burstLimiter: { limit: async () => ({ success: true }) },
    });
    const app = createApp({ storage: adapter, hosted: { publicPolicy: policy, billing: client() } });

    const largeBody = JSON.stringify({
      type: 'checkout.session.completed',
      id: 'evt_large_payload',
      livemode: false,
      data: { object: { id: paid, padding: 'x'.repeat(120_000) } },
    });
    const largeRes = await app.request('/v1/webhooks/stripe', {
      method: 'POST',
      headers: { 'Stripe-Signature': await signed(largeBody, now), 'Content-Type': 'application/json' },
      body: largeBody,
    });
    expect(largeRes.status).toBe(200);
    expect(await billingStore.hasEvent('evt_large_payload')).toBe(true);

    const tooLargeBody = 'x'.repeat(520_000);
    const tooLargeRes = await app.request('/v1/webhooks/stripe', {
      method: 'POST',
      headers: { 'Stripe-Signature': await signed(tooLargeBody, now), 'Content-Type': 'application/json' },
      body: tooLargeBody,
    });
    expect(tooLargeRes.status).toBe(413);

    const pageRes = await app.request('/billing/complete');
    expect(pageRes.status).toBe(200);
    expect(pageRes.headers.get('Content-Security-Policy')).toContain("style-src 'self'");
    expect(pageRes.headers.get('Cache-Control')).toContain('no-transform');
    expect(pageRes.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    const pageHtml = await pageRes.text();
    expect(pageHtml).toContain('/billing/complete.css');
    expect(pageHtml).toContain('/app');

    const cssRes = await app.request('/billing/complete.css');
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get('Content-Type')).toContain('text/css');
    expect(cssRes.headers.get('Cache-Control')).toContain('no-store');
    const cssText = await cssRes.text();
    expect(cssText).toContain('#C62828');
    expect(cssText).toContain('#FFFFFF');
  });

  it('keeps Pro on partial refund and downgrades on full refund of latest invoice', async () => {
    const billing = client();
    const { account_id: id } = await billing.claim(claim());
    expect(await adapter.getHostedPlan(id)).toBe('pro');

    // Partial refund does not cancel Pro access
    chargeRefunded = false;
    chargeAmountRefunded = 200;
    now += 1000;
    await billing.webhook(await webhook('charge.refunded', 'evt_partial_refund', { id: 'ch_fixture' }));
    expect(await adapter.getHostedPlan(id)).toBe('pro');

    // Full refund via refund.created revokes Pro access
    chargeRefunded = true;
    chargeAmountRefunded = 500;
    now += 1000;
    await billing.webhook(await webhook('refund.created', 'evt_full_refund', { id: 're_fixture', charge: 'ch_fixture' }));
    expect(await adapter.getHostedPlan(id)).toBe('free');

    // Subsequent customer.subscription.updated or claim on the refunded latest invoice MUST NOT re-upgrade to Pro
    now += 1000;
    await billing.webhook(await webhook('customer.subscription.updated', 'evt_post_refund_sync', { id: subscription }));
    expect(await adapter.getHostedPlan(id)).toBe('free');
    await expect(billing.claim(claim())).rejects.toMatchObject({ status: 409 });
  });

  it('resolves refunded invoice via /v1/invoice_payments on Stripe API >= 2025-03-31.basil (no charge.invoice)', async () => {
    const basilFetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === `/v1/checkout/sessions/${paid}`) {
        return Response.json({
          id: paid, payment_link: paymentLink, livemode: false, mode: 'subscription',
          currency: 'usd', amount_subtotal: 500, line_items: items(),
          status: 'complete', payment_status: 'paid', created: Math.floor(date / 1000),
          subscription: current(), customer,
        });
      }
      if (url.pathname === `/v1/subscriptions/${subscription}`) return Response.json(current());
      if (url.pathname === `/v1/charges/ch_basil`) {
        return Response.json({
          id: 'ch_basil', refunded: true, amount: 500, amount_refunded: 500,
          payment_intent: 'pi_basil',
        });
      }
      if (url.pathname === '/v1/invoice_payments') {
        expect(url.searchParams.get('payment[payment_intent]')).toBe('pi_basil');
        return Response.json({ data: [{ invoice: 'in_fixture' }] });
      }
      if (url.pathname === `/v1/invoices/in_fixture`) {
        return Response.json({
          id: 'in_fixture',
          parent: { subscription_details: { subscription } },
        });
      }
      return new Response(null, { status: 404 });
    });
    const billing = createStripeBilling(fixture, billingStore, { fetcher: basilFetcher, now: () => now })!;
    const { account_id: id } = await billing.claim(claim());
    expect(await adapter.getHostedPlan(id)).toBe('pro');

    now += 1000;
    await billing.webhook(await webhook('charge.refunded', 'evt_basil_refund', { id: 'ch_basil' }));
    expect(await adapter.getHostedPlan(id)).toBe('free');
  });
});
