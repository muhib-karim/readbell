export const billingPageHeaders = {
  'Cache-Control': 'no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
};

export const billingCompletePage = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Activate readBell Pro</title><main><h1>Activate readBell Pro</h1>
<p id="status" role="status" aria-live="polite">Checking your Stripe checkout. Keep this tab open.</p>
<p id="result" hidden>Copy your readBell Pro API key into a private credential store. Use it with the Authorization bearer header.</p>
<p><output id="key"></output></p><p><button id="copy" type="button" hidden>Copy key</button> <button id="retry" type="button" hidden>Check again</button></p>
<p><a href="/SKILL.md">Read the setup guide</a> · <a href="mailto:contact@muhibkarim.me">Contact support</a></p>
<p>Do not share this activation URL or your key. If you need help, send your Stripe receipt number, never your key.</p></main>
<script src="/billing/complete.js" defer></script></html>`;

export const billingCompleteScript = String.raw`
(() => {
  const status = document.getElementById('status');
  const retry = document.getElementById('retry');
  const copy = document.getElementById('copy');
  const keyOutput = document.getElementById('key');
  const storageKey = 'readbell.checkout.pending.v1';
  const ref = new URLSearchParams(location.search).get('session_id');
  const validRef = v => /^cs_(?:live|test)_[A-Za-z0-9]{12,130}$/.test(v || '');
  let pending;
  try { pending = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch { /* Allow a single attempt without storage. */ }
  if (ref && !validRef(ref)) {
    history.replaceState(null, '', '/billing/complete');
    status.textContent = 'This activation link was not recognized. Open the link shown after your Stripe checkout.';
    return;
  }
  if (validRef(ref) && pending?.session_id !== ref) {
    pending = { session_id: ref, api_key: 'rb_live_' + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('') };
  }
  if (!validRef(pending?.session_id) || !/^rb_live_[0-9a-f]{64}$/.test(pending?.api_key || '')) {
    status.textContent = 'No checkout reference was found. Open the link shown after your Stripe checkout.';
    return;
  }
  try { sessionStorage.setItem(storageKey, JSON.stringify(pending)); history.replaceState(null, '', '/billing/complete'); } catch { /* Referrer-Policy keeps any remaining URL private. */ }
  let busy = false;
  async function claim() {
    if (busy) return;
    busy = true;
    retry.hidden = true;
    status.textContent = 'Checking your Stripe checkout. Keep this tab open.';
    try {
      const response = await fetch('/v1/billing/claim', { method: 'POST', cache: 'no-store', credentials: 'omit',
        redirect: 'error', headers: {'Content-Type':'application/json'}, body: JSON.stringify(pending) });
      const body = await response.json();
      if (response.ok && body.plan === 'pro' && typeof body.account_id === 'string') {
        status.textContent = pending.session_id.startsWith('cs_test_') ? 'Sandbox Pro test passed. This key will not work in live mode.' : 'readBell Pro is active.';
        keyOutput.textContent = pending.api_key;
        document.getElementById('result').hidden = false;
        copy.hidden = false;
      } else if (body.error === 'checkout_already_claimed') {
        status.textContent = 'This checkout has already been activated. Use the original tab or contact support if you no longer have the key.';
      } else if (response.status === 404) {
        status.textContent = 'Stripe could not verify this checkout. Contact support if your receipt shows a payment.';
      } else {
        status.textContent = 'Activation is not ready yet. If Stripe shows payment complete, wait a moment and check again in this tab. Do not pay again.';
        retry.hidden = false;
      }
    } catch {
      status.textContent = 'The activation check did not finish. Check again in this tab. Do not pay again.';
      retry.hidden = false;
    } finally { busy = false; }
  }
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(pending.api_key); status.textContent = 'Key copied. Save it in a private credential store.'; }
    catch { status.textContent = 'Select and copy the key shown below.'; }
  });
  retry.addEventListener('click', claim);
  claim();
})();
`;
