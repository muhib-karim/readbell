import { sha256Hex } from './crypto.js';
import { ServiceError } from './service.js';
import type { FetchLike } from '../types.js';

export type Plan = 'free' | 'pro';
export interface BillingSnapshot {
  subscriptionId: string;
  customerId: string;
  livemode: boolean;
  plan: Plan;
  status: string;
  observedAt: number;
  refundedInvoiceId?: string | null;
}
export interface CheckoutClaim { sessionHash: string; expiresAt: number }
export interface BillingReceipt { id: string; receivedAt: number }
export interface BillingStore {
  hasEvent(id: string): Promise<boolean>;
  hasSubscription(id: string): Promise<boolean>;
  getRefundedInvoiceId?(subscriptionId: string): Promise<string | null>;
  record(snapshot: BillingSnapshot | null, claim?: CheckoutClaim, event?: BillingReceipt): Promise<void>;
  claim(sessionHash: string, keyHash: string, keyPrefix: string, now: number): Promise<{accountId: string} | null>;
}
export interface StripeConfig { apiKey: string; webhookSecret: string; priceId: string; paymentLinkId: string; live: boolean }

const bytes = new TextEncoder();
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
function externalId(value: unknown, prefix: string): string | null {
  const raw = typeof value === 'string' ? value : object(value).id;
  return typeof raw === 'string' && raw.length <= 150 && raw.startsWith(prefix) && /^[a-zA-Z0-9_]+$/.test(raw) ? raw : null;
}
const CLAIM_WINDOW_MS = 24 * 3600_000;
const SUPPORTED_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
  'invoice.paid',
  'charge.refunded',
  'refund.created',
]);
function invalidSignature() { return new ServiceError(400, 'invalid_stripe_signature', 'A current, valid Stripe signature is required.'); }

export async function verifyStripeSignature(body: Uint8Array, header: string | undefined, secret: string, nowMs: number): Promise<void> {
  if (!header || header.length > 4096 || !secret) throw invalidSignature();
  const fields = header.split(',').map(s => s.trim());
  const times = fields.filter(p => /^t=/.test(p));
  if (times.length !== 1 || !/^t=\d{1,12}$/.test(times[0]!)) throw invalidSignature();
  const timestamp = times[0]!.slice(2);
  if (Math.abs(Math.floor(nowMs / 1000) - Number(timestamp)) > 300) throw invalidSignature();
  const candidates = fields.filter(p => /^v1=[0-9a-f]{64}$/i.test(p)).map(p => p.slice(3));
  if (!candidates.length || candidates.length > 10) throw invalidSignature();
  const prefix = bytes.encode(`${timestamp}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix);
  signed.set(body, prefix.length);
  const key = await crypto.subtle.importKey('raw', bytes.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
  // Web Crypto compares the HMAC; call every candidate to support Stripe secret rotation.
  const valid = await Promise.all(candidates.map(s => crypto.subtle.verify('HMAC', key, Uint8Array.from(s.match(/../g)!.map(x => parseInt(x, 16))), signed)));
  if (!valid.some(Boolean)) throw invalidSignature();
}

export async function readBillingBytes(request: Request, max: number): Promise<Uint8Array> {
  const declared = request.headers.get('content-length');
  if (declared && Number(declared) > max) throw new ServiceError(413, 'billing_request_too_large', 'Request too large.');
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.length;
      if (length > max) {
        await reader.cancel();
        throw new ServiceError(413, 'billing_request_too_large', 'Request too large.');
      }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return body;
}

function parseJson(data: Uint8Array): Record<string, unknown> {
  try { return object(JSON.parse(new TextDecoder('utf-8', {fatal:true, ignoreBOM:false}).decode(data))); }
  catch { throw new ServiceError(400, 'invalid_billing_payload', 'Invalid billing request.'); }
}

export function createStripeBilling(config: StripeConfig, store: BillingStore, options: {fetcher?: FetchLike; now?: () => number} = {}) {
  const clock = options.now ?? Date.now;
  const mode = config.live ? 'live' : 'test';
  const expectedSessionPrefix = `cs_${mode}_`;
  if (!new RegExp(`^(?:r|s)k_${mode}_[A-Za-z0-9]{12,}$`).test(config.apiKey)
    || !/^whsec_[A-Za-z0-9_]{12,}$/.test(config.webhookSecret)
    || !externalId(config.priceId, 'price_') || !externalId(config.paymentLinkId, 'plink_')) return undefined;

  async function stripe(path: string): Promise<Record<string, unknown>> {
    try {
      const response = await (options.fetcher ?? fetch)(`https://api.stripe.com/v1/${path}`, {
        method:'GET', headers:{Authorization:`Bearer ${config.apiKey}`,Accept:'application/json'},
        redirect:'manual', signal:AbortSignal.timeout(8000),
      });
      // Never follow or forward a redirect with the Stripe credential.
      if (response.redirected || (response.status >= 300 && response.status < 400)) {
        throw new Error('Unexpected Stripe redirect');
      }
      if (response.status === 404) throw new ServiceError(404, 'billing_checkout_not_found', 'This checkout could not be verified.');
      if (!response.ok) throw new Error('Stripe did not return success');
      return object(await response.json());
    } catch (err) {
      if (err instanceof ServiceError) throw err;
      throw new ServiceError(503, 'billing_verification_unavailable', 'Billing verification is temporarily unavailable.');
    }
  }

  function expectedItem(item: unknown) {
    const entry = object(item);
    const price = object(entry.price);
    const recurring = object(price.recurring);
    return entry.quantity === 1 && price.id === config.priceId && price.currency === 'usd' && price.unit_amount === 500
      && recurring.interval === 'month' && recurring.interval_count === 1;
  }
  function exactlyOneExpected(list: unknown) {
    const {data,has_more} = object(list);
    return has_more === false && Array.isArray(data) && data.length === 1 && expectedItem(data[0]);
  }
  function snapshot(raw: Record<string, unknown>, observedAt: number): BillingSnapshot | null {
    const subscriptionId = externalId(raw.id, 'sub_');
    const customerId = externalId(raw.customer, 'cus_');
    if (!subscriptionId || !customerId || raw.livemode !== config.live || typeof raw.status !== 'string') return null;
    const invoice = object(raw.latest_invoice);
    const failedLatestInvoice = (invoice.status === 'open' || invoice.status === 'uncollectible')
      && integer(invoice.attempt_count) && invoice.attempt_count > 0 && invoice.paid !== true;
    const status = !exactlyOneExpected(raw.items) ? 'price_mismatch' : failedLatestInvoice ? 'payment_failed' : raw.status;
    return {subscriptionId,customerId,livemode:config.live,observedAt,status,plan:status === 'active' || status === 'trialing' ? 'pro' : 'free'};
  }

  async function applyStickyRefund(raw: Record<string, unknown>, base: BillingSnapshot): Promise<BillingSnapshot> {
    if (!store.getRefundedInvoiceId) return base;
    const refundedInv = await store.getRefundedInvoiceId(base.subscriptionId);
    const latestInvoiceId = externalId(raw.latest_invoice, 'in_');
    if (refundedInv && (!latestInvoiceId || latestInvoiceId === refundedInv)) {
      return {
        ...base,
        status: base.status === 'canceled' ? 'canceled' : 'refunded',
        plan: 'free',
        refundedInvoiceId: refundedInv,
      };
    }
    return base;
  }

  async function resolveInvoiceIdFromCharge(charge: Record<string, unknown>): Promise<string | null> {
    const direct = externalId(charge.invoice, 'in_');
    if (direct) return direct;
    // Stripe API >= 2025-03-31.basil removed charge.invoice; resolve via /v1/invoice_payments
    const paymentIntentId = externalId(charge.payment_intent, 'pi_');
    const chargeId = externalId(charge.id, 'ch_');
    const query = paymentIntentId
      ? new URLSearchParams([
          ['payment[type]', 'payment_intent'],
          ['payment[payment_intent]', paymentIntentId],
        ])
      : chargeId
        ? new URLSearchParams([
            ['payment[type]', 'charge'],
            ['payment[charge]', chargeId],
          ])
        : null;
    if (!query) return null;
    try {
      const list = await stripe(`invoice_payments?${query}`);
      const data = Array.isArray(list.data) ? list.data : [];
      const first = object(data[0]);
      return externalId(first.invoice, 'in_');
    } catch (err) {
      if (err instanceof ServiceError && err.status === 404) return null;
      throw err;
    }
  }

  async function inspectCheckout(sessionId: string): Promise<{state: BillingSnapshot; claim: CheckoutClaim} | null> {
    const observedAt = clock();
    const expand = new URLSearchParams([['expand[]','line_items'],['expand[]','subscription'],['expand[]','subscription.latest_invoice']]);
    const session = await stripe(`checkout/sessions/${encodeURIComponent(sessionId)}?${expand}`);
    const conversion = object(session.currency_conversion);
    const validUsd = session.currency === 'usd' && session.amount_subtotal === 500;
    const validAdaptive = typeof session.currency === 'string' && /^[a-z]{3}$/.test(session.currency)
      && integer(session.amount_subtotal) && session.amount_subtotal > 0
      && conversion.source_currency === 'usd' && conversion.amount_subtotal === 500;
    if (session.id !== sessionId || session.payment_link !== config.paymentLinkId || session.livemode !== config.live
      || session.mode !== 'subscription' || (!validUsd && !validAdaptive)
      || !exactlyOneExpected(session.line_items)) return null;
    if (session.status !== 'complete' || session.payment_status !== 'paid') return null;
    const subscription = object(session.subscription);
    const baseState = snapshot(subscription, observedAt);
    if (!baseState || baseState.customerId !== externalId(session.customer,'cus_') || !integer(session.created) || !integer(subscription.created)) return null;
    const state = await applyStickyRefund(subscription, baseState);
    const checkoutStartedAt = Math.max(session.created, subscription.created) * 1000;
    if (checkoutStartedAt > observedAt + 300_000 || checkoutStartedAt + CLAIM_WINDOW_MS < observedAt) return null;
    return {state,claim:{sessionHash:await sha256Hex(sessionId),expiresAt:checkoutStartedAt + CLAIM_WINDOW_MS}};
  }

  return {
    async webhook(request: Request) {
      const now = clock();
      const raw = await readBillingBytes(request, 512_000);
      await verifyStripeSignature(raw, request.headers.get('stripe-signature') ?? undefined, config.webhookSecret, now);
      const event = parseJson(raw);
      const id = externalId(event.id, 'evt_');
      if (!id || event.livemode !== config.live || typeof event.type !== 'string') throw new ServiceError(400,'invalid_stripe_event','Invalid Stripe event.');
      if (!SUPPORTED_EVENTS.has(event.type) || await store.hasEvent(id)) return;
      const receipt = {id,receivedAt:now};
      const payload = object(object(event.data).object);
      if (event.type.startsWith('checkout.session.')) {
        const sessionId = externalId(payload.id, expectedSessionPrefix);
        const checkout = sessionId ? await inspectCheckout(sessionId) : null;
        await store.record(checkout?.state ?? null, checkout?.claim, receipt);
        return;
      }
      if (event.type === 'charge.refunded' || event.type === 'refund.created') {
        const chargeId =
          event.type === 'charge.refunded'
            ? externalId(payload.id, 'ch_')
            : externalId(payload.charge, 'ch_');
        const resolvedCharge = chargeId
          ? await stripe(`charges/${encodeURIComponent(chargeId)}`)
          : null;
        const isFullRefund = Boolean(
          resolvedCharge &&
            resolvedCharge.refunded === true &&
            integer(resolvedCharge.amount) &&
            integer(resolvedCharge.amount_refunded) &&
            resolvedCharge.amount_refunded >= resolvedCharge.amount
        );
        if (!isFullRefund || !resolvedCharge) {
          await store.record(null, undefined, receipt);
          return;
        }
        const invoiceId = await resolveInvoiceIdFromCharge(resolvedCharge);
        const invoice = invoiceId
          ? await stripe(`invoices/${encodeURIComponent(invoiceId)}`)
          : null;
        const subId = externalId(
          invoice?.subscription ??
            object(object(invoice?.parent).subscription_details).subscription,
          'sub_'
        );
        if (!subId || !(await store.hasSubscription(subId))) {
          await store.record(null, undefined, receipt);
          return;
        }
        const observedAt = clock();
        const subRaw = await stripe(
          `subscriptions/${encodeURIComponent(subId)}?${new URLSearchParams([['expand[]', 'latest_invoice']])}`
        );
        const current = snapshot(subRaw, observedAt);
        if (!current || current.subscriptionId !== subId) {
          throw new ServiceError(
            503,
            'billing_verification_unavailable',
            'Could not verify subscription state.'
          );
        }
        const latestInvoiceId = externalId(subRaw.latest_invoice, 'in_');
        const refundedLatest = !latestInvoiceId || latestInvoiceId === invoiceId;
        const nextSnapshot: BillingSnapshot = refundedLatest
          ? {
              ...current,
              status: current.status === 'canceled' ? 'canceled' : 'refunded',
              plan: 'free',
              refundedInvoiceId: invoiceId ?? latestInvoiceId ?? null,
            }
          : current;
        await store.record(nextSnapshot, undefined, receipt);
        return;
      }
      const subId = event.type.startsWith('customer.subscription.') ? externalId(payload.id, 'sub_')
        : externalId(payload.subscription ?? object(object(payload.parent).subscription_details).subscription, 'sub_');
      if (!subId || !await store.hasSubscription(subId)) { await store.record(null, undefined, receipt); return; }
      const observedAt = clock();
      const subRaw = await stripe(`subscriptions/${encodeURIComponent(subId)}?${new URLSearchParams([['expand[]','latest_invoice']])}`);
      const baseCurrent = snapshot(subRaw, observedAt);
      if (!baseCurrent || baseCurrent.subscriptionId !== subId) throw new ServiceError(503,'billing_verification_unavailable','Could not verify subscription state.');
      const current = await applyStickyRefund(subRaw, baseCurrent);
      await store.record(current, undefined, receipt);
    },
    async claim(request: Request) {
      const body = parseJson(await readBillingBytes(request, 4096));
      const sessionId = externalId(body.session_id, expectedSessionPrefix);
      const key = typeof body.api_key === 'string' ? body.api_key : '';
      if (!sessionId || !/^cs_(?:live|test)_[a-zA-Z0-9]{12,130}$/.test(sessionId) || !/^rb_live_[0-9a-f]{64}$/.test(key)) throw new ServiceError(400,'invalid_checkout_claim','A valid checkout reference and claim key are required.');
      const checkout = await inspectCheckout(sessionId);
      if (!checkout || checkout.state.plan !== 'pro') throw new ServiceError(409,'checkout_not_ready','Checkout is not ready for activation, or the activation link has expired.');
      await store.record(checkout.state, checkout.claim);
      const result = await store.claim(checkout.claim.sessionHash, await sha256Hex(key), key.slice(0, 12), clock());
      if (!result) throw new ServiceError(409,'checkout_already_claimed','This checkout cannot be claimed with this key.');
      return {account_id:result.accountId,plan:'pro' as const};
    },
  };
}

export type StripeBilling = NonNullable<ReturnType<typeof createStripeBilling>>;
