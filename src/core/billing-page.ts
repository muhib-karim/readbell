export const billingPageHeaders = {
  'Cache-Control': 'private, no-store, max-age=0, no-transform',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
};

export const billingCompleteStyles = `:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;padding:40px 20px;background:#FFFFFF;color:#111827;border-top:3px solid #C62828;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased}
main{max-width:560px;margin:24px auto;padding:32px;background:#FFFFFF;border:1px solid #E5E7EB;border-radius:14px;box-shadow:0 1px 2px rgba(17,24,39,.04),0 3px 10px rgba(17,24,39,.03)}
h1{margin:0 0 12px;font-size:1.5rem;line-height:1.25;letter-spacing:-.02em}
p{margin:0 0 14px;color:#4B5563}
p:last-child{margin-bottom:0}
#status{color:#111827;font-weight:500}
output#key:not(:empty){display:block;padding:14px 16px;background:#F7F7F8;color:#111827;border:1px solid #E5E7EB;border-inline-start:3px solid #C62828;border-radius:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:.875rem;word-break:break-all;user-select:all}
button{min-height:44px;padding:0 18px;border-radius:10px;font:600 .875rem/1 inherit;cursor:pointer}
#copy{border:1px solid #C62828;background:#C62828;color:#FFFFFF}
#copy:hover{background:#A61E1E;border-color:#A61E1E}
#retry{border:1px solid #D1D5DB;background:#F8F9FA;color:#111827}
#retry:hover{background:#F3F4F6}
a{color:#C62828;text-decoration:underline;text-underline-offset:3px}
.links,.note{font-size:.875rem}
:focus-visible{outline:2px solid #C62828;outline-offset:2px}
`;

export const billingCompletePage = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Activate readBell Pro</title><link rel="stylesheet" href="/billing/complete.css"><main><h1>Activate readBell Pro</h1>
<p id="status" role="status" aria-live="polite">Checking your Stripe checkout. Keep this tab open.</p>
<p id="result" hidden>Copy your readBell Pro API key into a private credential store. Use it with the Authorization bearer header.</p>
<p><output id="key"></output></p><p><button id="copy" type="button" hidden>Copy key</button> <button id="retry" type="button" hidden>Check again</button></p>
<p class="links"><a href="/app">Open readBell Console</a> · <a href="/SKILL.md">Setup guide</a> · <a href="mailto:contact@muhibkarim.me">Support</a></p>
<p class="note">Do not share this activation URL or your key. If you need help, send your Stripe receipt number, never your key.</p></main>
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
