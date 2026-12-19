export const consolePageHeaders = {
  'Cache-Control': 'private, no-store, max-age=0, no-transform',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
};

export const consoleStyles = `:root{color-scheme:light;--brand:#C62828;--brand-hover:#A61E1E;--brand-tint:#FEF2F2;--ink:#111827;--muted:#4B5563;--line:#E5E7EB;--surface:#FFFFFF;--elev:#F8F9FA}
*{box-sizing:border-box}
body{margin:0;background:var(--surface);color:var(--ink);border-top:3px solid var(--brand);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.55;-webkit-font-smoothing:antialiased}
.wrap{max-width:1040px;margin:0 auto;padding:24px 20px 56px}
.topbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding-bottom:18px;border-bottom:1px solid var(--line);margin-bottom:24px}
.brand{display:inline-flex;align-items:center;gap:10px;text-decoration:none;color:var(--ink);font-weight:700;font-size:1.125rem;letter-spacing:-.02em}
.brand-dot{display:inline-block;width:10px;height:10px;border-radius:999px;background:var(--brand)}
.topbar-meta{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.pill{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:var(--elev);color:var(--muted);font-size:.75rem;font-weight:600}
.pill-brand{border-color:#F5C2C2;background:var(--brand-tint);color:var(--brand)}
.pill-warn{border-color:#FDE68A;background:#FFFBEB;color:#92400E}
.pill-ok{border-color:#BBF7D0;background:#F0FDF4;color:#166534}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:22px;margin-bottom:20px;box-shadow:0 1px 2px rgba(17,24,39,.04),0 3px 10px rgba(17,24,39,.03)}
h1{margin:0 0 8px;font-size:1.5rem;letter-spacing:-.025em}
h2{margin:0 0 12px;font-size:1.125rem;letter-spacing:-.015em}
p{margin:0 0 12px;color:var(--muted)}
p:last-child{margin-bottom:0}
.note{padding:12px 14px;border-radius:10px;background:var(--elev);border:1px solid var(--line);font-size:.875rem;color:var(--muted);margin-bottom:16px}
.grid{display:grid;grid-template-columns:1fr;gap:20px}
@media(min-width:860px){.grid{grid-template-columns:1fr 1fr}}
.field{margin-bottom:12px}
label{display:block;font-size:.8125rem;font-weight:600;color:var(--ink);margin-bottom:4px}
input[type=text],input[type=password],input[type=number],select,textarea{width:100%;min-height:42px;padding:9px 12px;border:1px solid #D1D5DB;border-radius:8px;font:inherit;font-size:.875rem;color:var(--ink);background:#FFFFFF}
textarea{min-height:92px;resize:vertical}
.row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.check-row{display:inline-flex;align-items:center;gap:8px;font-size:.875rem;color:var(--ink);margin-bottom:12px;cursor:pointer}
button,.btn{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:0 16px;border-radius:10px;font:600 .875rem/1 inherit;cursor:pointer;text-decoration:none}
.btn-primary{border:1px solid var(--brand);background:var(--brand);color:#FFFFFF}
.btn-primary:hover{background:var(--brand-hover);border-color:var(--brand-hover)}
.btn-secondary{border:1px solid #D1D5DB;background:var(--elev);color:var(--ink)}
.btn-secondary:hover{background:#F3F4F6}
.btn-sm{min-height:40px;padding:0 12px;border-radius:8px;font-size:.75rem}
button:disabled{opacity:.6;cursor:not-allowed}
.field-hint{font-size:.75rem;color:var(--muted);margin:4px 0 0}
.status-msg{font-size:.875rem;font-weight:500;color:var(--ink);margin:8px 0 0}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:.8125rem;word-break:break-all}
pre{white-space:pre-wrap;overflow-x:auto}
.key-box{padding:12px 14px;background:#F7F7F8;border:1px solid var(--line);border-inline-start:3px solid var(--brand);border-radius:8px;margin:10px 0}
.list{display:flex;flex-direction:column;gap:12px}
.item{border:1px solid var(--line);border-radius:10px;padding:14px;background:var(--surface)}
.item-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.item-title{font-weight:600;color:var(--ink);font-size:.9375rem;overflow-wrap:anywhere}
.item-sub{font-size:.8125rem;color:var(--muted);margin-bottom:8px}
.empty{font-size:.875rem;color:var(--muted);padding:12px 0}
.mt-14{margin-top:14px}
.m-0{margin:0}
a{color:var(--brand)}
:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
`;

export const consolePageHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Live Console · readBell</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 36 36'%3E%3Crect width='36' height='36' rx='8' fill='%23C62828'/%3E%3Crect x='5' y='9' width='21' height='19' rx='3.5' fill='none' stroke='%23FFFFFF' stroke-width='2'/%3E%3Cpath d='M7.2 12L15.5 18.8L23.8 12' fill='none' stroke='%23FFFFFF' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3Ccircle cx='26.5' cy='11.5' r='5.5' fill='%23FFFFFF'/%3E%3Cpath d='M24.3 11.6L25.8 13.1L28.8 10.1' fill='none' stroke='%23C62828' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E">
<link rel="stylesheet" href="/console.css">
</head>
<body>
<div class="wrap">
  <header class="topbar">
    <a class="brand" href="/"><span class="brand-dot" aria-hidden="true"></span><span>readBell Console</span></a>
    <div class="topbar-meta">
      <span id="plan-badge" class="pill">Signed out</span>
      <span id="stream-badge" class="pill" hidden>Live idle</span>
      <button id="btn-push" title="Notifications require permission and this Console tab to stay open" type="button" class="btn-secondary btn-sm" hidden>Enable Tab Notifications</button>
      <button id="btn-refresh" type="button" class="btn-secondary btn-sm" hidden>Refresh</button>
      <button id="btn-logout" type="button" class="btn-secondary btn-sm" hidden>Disconnect</button>
    </div>
  </header>

  <section id="auth-panel" class="card">
    <h1>Connect your readBell account</h1>
    <p>Monitor opens and clicks and configure the notification channels supported by this instance.</p>
    <div class="grid">
      <form id="form-connect">
        <h2>Use an existing API key</h2>
        <div class="field">
          <label for="api-key-input">API Key (rb_live_...)</label>
          <input id="api-key-input" type="password" placeholder="rb_live_..." autocomplete="off">
        </div>
        <label class="check-row"><input id="remember-key" type="checkbox"> Remember key in this browser</label>
        <button id="btn-connect" type="submit" class="btn-primary">Connect Console</button>
      </form>
      <form id="form-register">
        <h2>New to readBell?</h2>
        <p>Create a free account in one click with zero OAuth or mailbox password.</p>
        <div class="field">
          <label for="register-label">Account label (optional)</label>
          <input id="register-label" type="text" placeholder="my-console">
        </div>
        <button id="btn-create-account" type="submit" class="btn-secondary">Create Free Account</button>
        <p id="register-closed-note" class="field-hint" hidden>New account registration is invite-only on this instance.</p>
      </form>
    </div>
    <p id="auth-status" class="status-msg" role="status" aria-live="polite"></p>
  </section>

  <div id="new-key-banner" class="card" hidden>
    <h2>Save your new API key</h2>
    <p>Copy this key into your private credential store now. It cannot be retrieved again after closing this session.</p>
    <div id="new-key-value" class="key-box mono"></div>
    <button id="btn-copy-new-key" type="button" class="btn-primary btn-sm">Copy Key</button>
    <p id="new-key-status" class="status-msg" role="status" aria-live="polite"></p>
  </div>

  <main id="dashboard" hidden>
    <h1>Live Console</h1>
    <div class="note">
      <strong>Signal honesty:</strong> Email opens depend on remote image loading. Clients such as Spark or Thunderbird block 1×1 tracking pixels by default, so <em>No Signal Yet</em> does not prove an email was unread. Use <strong>Link Tracking</strong> or <strong>Signature Badge</strong> mode for higher-confidence signals.
    </div>

    <div class="grid">
      <section class="card">
        <form id="form-wrap">
          <h2>Wrap &amp; Track an Email</h2>
          <div class="field">
            <label for="wrap-subject">Subject</label>
            <input id="wrap-subject" type="text" placeholder="Q4 Proposal">
          </div>
          <div class="field">
            <label for="wrap-recipient">Recipient hint</label>
            <input id="wrap-recipient" type="text" placeholder="alice@example.com">
          </div>
          <div class="field">
            <label for="wrap-mode">Tracking mode</label>
            <select id="wrap-mode">
              <option value="clean">Clean invisible (2×2 PNG, no CSS hiding)</option>
              <option value="signature_badge">Signature badge (16×16 visible icon, Spark-resilient)</option>
              <option value="classic">Classic 1×1 GIF</option>
            </select>
          </div>
          <div class="field">
            <label for="wrap-format">Format</label>
            <select id="wrap-format">
              <option value="text" selected>Plain text (auto-link)</option>
              <option value="html">HTML</option>
            </select>
          </div>
          <div class="field">
            <label for="wrap-body">Email body</label>
            <textarea id="wrap-body" placeholder="Hi Alice, review our link: https://example.com/proposal"></textarea>
          </div>
          <div class="field">
            <label for="wrap-self-open">Self-open grace (seconds)</label>
            <input id="wrap-self-open" type="number" min="0" max="300" value="5">
          </div>
          <label class="check-row"><input id="wrap-clicks" type="checkbox" checked> Rewrite HTTPS links for click tracking</label>
          <div class="row">
            <button id="btn-wrap" type="submit" class="btn-primary">Wrap Email</button>
            <button id="btn-copy-wrapped" type="button" class="btn-secondary" hidden>Copy Tracked HTML</button>
          </div>
        </form>
        <p id="wrap-status" class="status-msg" role="status" aria-live="polite"></p>
        <pre id="wrap-output" class="key-box mono" hidden></pre>
      </section>

      <section class="card">
        <form id="form-add-alert">
          <h2>Notification Channels</h2>
          <p id="alerts-disabled-note" class="note" hidden>Outbound alerts are disabled on this instance.</p>
          <div class="field">
            <label for="alert-channel">Channel</label>
            <select id="alert-channel">
              <option value="ntfy" selected>ntfy push topic</option>
              <option value="slack">Slack Incoming Webhook</option>
              <option value="discord">Discord Webhook</option>
              <option value="telegram">Telegram (&lt;bot_token&gt;:&lt;chat_id&gt;)</option>
              <option value="webhook">Custom HTTPS Webhook (live verified)</option>
              <option value="email">Email alert (double opt-in)</option>
            </select>
          </div>
          <div class="field">
            <label for="alert-dest">Destination</label>
            <input id="alert-dest" type="text" placeholder="my-readbell-topic or https://ntfy.sh/my-topic">
            <p id="alert-dest-hint" class="field-hint">Choose an unguessable topic slug (4-128 chars) or an https://ntfy.sh/&lt;topic&gt; URL. Hosted ntfy delivery is best effort and subject to provider rate limits.</p>
          </div>
          <div class="field" id="alert-secret-wrap" hidden>
            <label for="alert-secret">Webhook HMAC Secret (optional)</label>
            <input id="alert-secret" type="password" placeholder="whsec_...">
          </div>
          <div class="field">
            <label for="alert-cooldown">Repeat-open alert cooldown (minutes)</label>
            <input id="alert-cooldown" type="number" min="0" max="1440" value="15">
          </div>
          <label class="check-row"><input id="alert-human-only" type="checkbox" checked> Suppress Apple MPP, bots, and self-opens</label>
          <button id="btn-add-alert" type="submit" class="btn-primary">Add Notification Channel</button>
        </form>
        <p id="alert-status" class="status-msg" role="status" aria-live="polite"></p>
        <div id="alerts-list" class="list mt-14"></div>
      </section>
    </div>

    <div class="grid">
      <section class="card">
        <h2>Tracked Emails</h2>
        <p id="emails-status" class="status-msg" role="status" aria-live="polite"></p>
        <div id="emails-list" class="list"></div>
      </section>

      <section class="card">
        <div class="item-head">
          <h2>Recent Signals</h2>
          <label class="check-row m-0"><input id="filter-human" type="checkbox" checked> Human-likely only</label>
        </div>
        <div id="events-list" class="list"></div>
      </section>
    </div>
  </main>
</div>
<script src="/console.js" defer></script>
</body>
</html>`;

export const consoleScript = String.raw`(() => {
  const SESSION_KEY = 'readbell.console.apiKey.v1';
  const $ = (id) => document.getElementById(id);

  let apiKey = '';
  let sse = null;
  let lastSeenEventMs = 0;
  let seenEventIds = new Set();
  let lastWrappedHtml = '';
  let pushEnabled = false;
  let capabilities = {
    email_alerts: true,
    outbound_alerts: true,
    registration_open: true,
    sse_live: false,
  };

  const CHANNEL_META = {
    ntfy: {
      placeholder: 'my-readbell-topic or https://ntfy.sh/my-topic',
      hint: 'Choose an unguessable topic slug (4-128 chars) or an https://ntfy.sh/<topic> URL. Hosted ntfy delivery is best effort and subject to provider rate limits.',
    },
    slack: {
      placeholder: 'https://hooks.slack.com/services/T000/B000/XXXX',
      hint: 'Create an Incoming Webhook in Slack and paste the https://hooks.slack.com/services/... URL.',
    },
    discord: {
      placeholder: 'https://discord.com/api/webhooks/123456789/abcdef',
      hint: 'Paste your Discord channel webhook URL (https://discord.com/api/webhooks/...).',
    },
    telegram: {
      placeholder: '123456789:AAH...:<chat_id>',
      hint: 'Format as <bot_token>:<chat_id> (or JSON {"bot_token":"...","chat_id":"..."}).',
    },
    webhook: {
      placeholder: 'https://your-server.example/readbell-hook',
      hint: 'HTTPS endpoint. Hosted mode verifies ownership with a live readbell.webhook.verify challenge.',
    },
    email: {
      placeholder: 'you@example.com',
      hint: 'Requires double opt-in: click the confirmation button from the verification email.',
    },
  };

  try {
    apiKey = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY) || '';
  } catch { /* ignore storage errors */ }

  function storeKey(key, remember) {
    apiKey = key;
    try {
      sessionStorage.setItem(SESSION_KEY, key);
      if (remember) localStorage.setItem(SESSION_KEY, key);
      else localStorage.removeItem(SESSION_KEY);
    } catch { /* ignore */ }
  }

  function clearStoredKey() {
    apiKey = '';
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch { /* ignore */ }
  }

  async function api(path, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const res = await fetch(path, Object.assign({}, opts, { headers, cache: 'no-store' }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const upstream = data && data.status ? ' (upstream ' + data.status + ')' : '';
      const err = new Error(data.message || data.error || ('HTTP ' + res.status + upstream));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function updateAlertChannelUI() {
    const ch = $('alert-channel').value;
    const meta = CHANNEL_META[ch] || CHANNEL_META.ntfy;
    $('alert-dest').placeholder = meta.placeholder;
    $('alert-dest-hint').textContent = meta.hint + (ch === 'email' && capabilities.email_alerts && capabilities.email_alerts_shared_limits
      ? ' Hosted email has shared daily limits and messages may be skipped when a limit is reached.' : '');
    $('alert-secret-wrap').hidden = ch !== 'webhook';
  }

  function applyCapabilities(caps) {
    if (!caps || typeof caps !== 'object') return;
    capabilities = Object.assign({}, capabilities, caps);

    const createBtn = $('btn-create-account');
    const regNote = $('register-closed-note');
    if (capabilities.registration_open === false) {
      createBtn.disabled = true;
      createBtn.hidden = true;
      regNote.hidden = false;
    } else {
      createBtn.disabled = false;
      createBtn.hidden = false;
      regNote.hidden = true;
    }

    const alertBtn = $('btn-add-alert');
    const alertsDisabledNote = $('alerts-disabled-note');
    if (capabilities.outbound_alerts === false) {
      alertBtn.disabled = true;
      alertsDisabledNote.hidden = false;
    } else {
      alertBtn.disabled = false;
      alertsDisabledNote.hidden = true;
    }

    const emailOpt = $('alert-channel').querySelector('option[value="email"]');
    if (emailOpt) {
      if (!capabilities.email_alerts) {
        emailOpt.disabled = true;
        emailOpt.textContent = 'Email alert (unavailable on this instance)';
        if ($('alert-channel').value === 'email') {
          $('alert-channel').value = 'ntfy';
        }
      } else {
        emailOpt.disabled = false;
        emailOpt.textContent = 'Email alert (double opt-in)';
      }
    }
    updateAlertChannelUI();
  }

  async function loadPreAuthCapabilities() {
    try {
      const res = await fetch('/', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const info = await res.json().catch(() => null);
      if (info && info.capabilities) {
        applyCapabilities(info.capabilities);
      }
    } catch { /* ignore transient failures */ }
  }

  function recordSeenEvents(evs) {
    if (!evs || evs.length === 0) return;
    let maxTs = lastSeenEventMs;
    for (const ev of evs) {
      if (ev.created_at_ms > maxTs) maxTs = ev.created_at_ms;
    }
    if (maxTs > lastSeenEventMs) {
      lastSeenEventMs = maxTs;
      seenEventIds = new Set();
    }
    for (const ev of evs) {
      if (ev.created_at_ms === lastSeenEventMs && ev.event_id) {
        seenEventIds.add(ev.event_id);
      }
    }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function stateLabel(state) {
    const map = {
      replied: ['Replied', 'pill pill-ok'],
      clicked: ['Clicked', 'pill pill-brand'],
      opened_human_likely: ['Opened · Likely Human', 'pill pill-brand'],
      proxied_prefetch_only: ['Proxy Prefetch Only', 'pill pill-warn'],
      scanner_only: ['Scanner / Self Only', 'pill'],
      no_signal_yet: ['No Signal Yet', 'pill'],
    };
    return map[state] || [state || 'Unknown', 'pill'];
  }

  function renderEmails(emails) {
    const box = $('emails-list');
    box.replaceChildren();
    if (!emails || emails.length === 0) {
      box.appendChild(el('p', 'empty', 'No tracked emails yet. Wrap one on the left or via MCP/REST.'));
      return;
    }
    for (const em of emails) {
      const card = el('div', 'item');
      const head = el('div', 'item-head');
      head.appendChild(el('span', 'item-title', em.subject || em.email_id));
      const [label, cls] = stateLabel(em.engagement_state);
      head.appendChild(el('span', cls, label));
      card.appendChild(head);

      if (em.subject) {
        card.appendChild(el('div', 'mono item-sub', em.email_id));
      }

      const clickCount = em.human_click_count != null ? em.human_click_count : em.click_count;
      const totalSuffix = (em.click_count !== undefined && em.click_count !== clickCount)
        ? ' (total: ' + em.click_count + ')'
        : '';
      const subText = (em.recipient_hint ? em.recipient_hint + ' · ' : '') +
        em.human_open_count + ' opens · ' + clickCount + ' clicks' + totalSuffix + ' · mode: ' + em.pixel_mode;
      card.appendChild(el('div', 'item-sub', subText));

      if (em.signal_note) {
        card.appendChild(el('div', 'item-sub', em.signal_note));
      }

      if (em.image_tracking_likely_blocked) {
        const warn = el('div', 'item-sub');
        warn.appendChild(el('span', 'pill pill-warn', 'Images likely blocked in recipient client'));
        card.appendChild(warn);
      }

      const actions = el('div', 'row');
      const muteBtn = el('button', 'btn-secondary btn-sm', em.muted ? 'Unmute Alerts' : 'Mute Alerts');
      muteBtn.type = 'button';
      muteBtn.addEventListener('click', async () => {
        try {
          $('emails-status').textContent = '';
          await api('/v1/emails/' + encodeURIComponent(em.email_id) + '/mute', {
            method: em.muted ? 'DELETE' : 'POST',
          });
          await refreshAll();
        } catch (err) {
          $('emails-status').textContent = err.message;
        }
      });
      actions.appendChild(muteBtn);

      if (!em.replied_at) {
        const repBtn = el('button', 'btn-secondary btn-sm', 'Mark Replied');
        repBtn.type = 'button';
        repBtn.addEventListener('click', async () => {
          try {
            $('emails-status').textContent = '';
            await api('/v1/emails/' + encodeURIComponent(em.email_id) + '/replied', { method: 'POST' });
            await refreshAll();
          } catch (err) {
            $('emails-status').textContent = err.message;
          }
        });
        actions.appendChild(repBtn);
      }
      card.appendChild(actions);
      box.appendChild(card);
    }
  }

  function renderEvents(events) {
    const box = $('events-list');
    box.replaceChildren();
    if (!events || events.length === 0) {
      box.appendChild(el('p', 'empty', 'No recorded events matching this filter yet.'));
      return;
    }
    for (const ev of events) {
      const card = el('div', 'item');
      const head = el('div', 'item-head');
      head.appendChild(el('span', 'item-title', ev.event_type));
      const badgeCls = ev.classification === 'human_likely' ? 'pill pill-brand' : 'pill';
      head.appendChild(el('span', badgeCls, ev.classification + ' (' + ev.confidence + ')'));
      card.appendChild(head);

      const when = new Date(ev.created_at).toLocaleString();
      const via = ev.metadata && ev.metadata.via ? ' · via ' + ev.metadata.via : '';
      const target = ev.target_url ? ' · ' + ev.target_url : '';
      card.appendChild(el('div', 'item-sub', when + ' · ' + ev.device + via + target));
      card.appendChild(el('div', 'mono item-sub', ev.email_id));
      box.appendChild(card);
    }
  }

  function renderAlerts(targets) {
    const box = $('alerts-list');
    box.replaceChildren();
    if (!targets || targets.length === 0) {
      box.appendChild(el('p', 'empty', 'No notification channels configured yet.'));
      return;
    }
    for (const t of targets) {
      const card = el('div', 'item');
      const head = el('div', 'item-head');
      head.appendChild(el('span', 'item-title', t.channel + ': ' + t.destination));
      const pill = !t.enabled
        ? el('span', 'pill pill-warn', 'Paused')
        : !t.verified
          ? el('span', 'pill pill-warn', 'Pending email verification')
          : el('span', 'pill pill-ok', 'Active');
      head.appendChild(pill);
      card.appendChild(head);

      const details = 'Cooldown: ' + t.cooldown_minutes + 'm · Failures: ' + t.consecutive_failures +
        (t.last_error ? ' · Last error: ' + t.last_error : '');
      card.appendChild(el('div', 'item-sub', details));

      const actions = el('div', 'row');
      if (t.verified && t.enabled) {
        const testBtn = el('button', 'btn-secondary btn-sm', 'Send Test');
        testBtn.type = 'button';
        testBtn.addEventListener('click', async () => {
          $('alert-status').textContent = 'Sending test alert...';
          try {
            const res = await api('/v1/alerts/' + encodeURIComponent(t.target_id) + '/test', { method: 'POST' });
            $('alert-status').textContent = res.ok
              ? (t.channel === 'email' ? 'Test email accepted for delivery. Check your inbox and spam folder.' : 'Test notification sent.')
              : ('Test failed: ' + (res.error || ('HTTP ' + (res.status || 'error'))));
            await refreshAlerts();
          } catch (err) {
            $('alert-status').textContent = err.message;
          }
        });
        actions.appendChild(testBtn);
      }

      const delBtn = el('button', 'btn-secondary btn-sm', 'Delete');
      delBtn.type = 'button';
      delBtn.addEventListener('click', async () => {
        if (!window.confirm('Delete notification channel "' + t.channel + ': ' + t.destination + '"?')) {
          return;
        }
        try {
          await api('/v1/alerts/' + encodeURIComponent(t.target_id), { method: 'DELETE' });
          await refreshAlerts();
        } catch (err) {
          $('alert-status').textContent = err.message;
        }
      });
      actions.appendChild(delBtn);
      card.appendChild(actions);
      box.appendChild(card);
    }
  }

  async function refreshAlerts() {
    const res = await api('/v1/alerts');
    renderAlerts(res.targets || []);
  }

  async function refreshAll() {
    if (!apiKey) return;
    const humanOnly = $('filter-human').checked;
    const [acct, emails, events, alerts] = await Promise.all([
      api('/v1/account'),
      api('/v1/emails?limit=25'),
      api('/v1/events?limit=25&human_only=' + (humanOnly ? 'true' : 'false')),
      api('/v1/alerts'),
    ]);
    if (acct && acct.capabilities) {
      applyCapabilities(acct.capabilities);
    }
    const planName = acct.plan === 'pro' ? 'Pro' : acct.plan === 'free' ? 'Free Hosted' : 'Self-Hosted';
    $('plan-badge').textContent = planName;
    $('plan-badge').className = acct.plan === 'pro' ? 'pill pill-brand' : 'pill';
    renderEmails(emails.emails || []);
    const list = events.events || [];
    recordSeenEvents(list);
    renderEvents(list);
    renderAlerts(alerts.targets || []);
  }

  function maybeNotifyBrowser(ev) {
    if (!pushEnabled || !('Notification' in window) || Notification.permission !== 'granted') return;
    if (ev.classification !== 'human_likely') return;
    new Notification('readBell · ' + ev.event_type, {
      body: (ev.target_url || ev.email_id) + ' (' + ev.device + ', ' + ev.confidence + ')',
    });
  }

  function startStream() {
    if (sse) { sse.close(); sse = null; }
    if (!apiKey) return;
    $('stream-badge').hidden = false;
    $('stream-badge').textContent = 'Live polling';
    sse = {
      timer: setInterval(async () => {
        if (!apiKey || document.hidden) return;
        try {
          const humanOnly = $('filter-human').checked;
          const fresh = await api(
            '/v1/events?limit=25&human_only=' +
              (humanOnly ? 'true' : 'false') +
              '&since=' +
              lastSeenEventMs
          );
          const evs = fresh.events || [];
          const unseen = evs.filter((ev) => !seenEventIds.has(ev.event_id));
          if (unseen.length > 0) {
            for (const ev of unseen) maybeNotifyBrowser(ev);
            recordSeenEvents(evs);
            await refreshAll();
          }
        } catch (err) {
          if (err && err.status === 401) {
            exitSignedOut();
            $('auth-status').textContent = 'Session disconnected: API key is invalid or was revoked.';
          }
        }
      }, 6000),
      close() { clearInterval(this.timer); }
    };
  }

  async function enterSignedIn() {
    $('auth-panel').hidden = true;
    $('dashboard').hidden = false;
    $('btn-refresh').hidden = false;
    $('btn-logout').hidden = false;
    if ('Notification' in window) {
      $('btn-push').hidden = false;
      if (Notification.permission === 'granted') {
        pushEnabled = true;
        $('btn-push').textContent = 'Tab Notifications On';
      } else if (Notification.permission === 'denied') {
        pushEnabled = false;
        $('btn-push').textContent = 'Notifications Blocked by Browser';
      } else {
        pushEnabled = false;
        $('btn-push').textContent = 'Enable Tab Notifications';
      }
    }
    await refreshAll();
    startStream();
  }

  function exitSignedOut() {
    if (sse) { sse.close(); sse = null; }
    clearStoredKey();
    lastSeenEventMs = 0;
    seenEventIds = new Set();
    lastWrappedHtml = '';
    pushEnabled = false;
    $('auth-panel').hidden = false;
    $('dashboard').hidden = true;
    $('new-key-banner').hidden = true;
    $('new-key-value').textContent = '';
    $('new-key-status').textContent = '';
    $('btn-copy-new-key').textContent = 'Copy Key';
    $('api-key-input').value = '';
    $('wrap-output').textContent = '';
    $('wrap-output').hidden = true;
    $('btn-copy-wrapped').hidden = true;
    $('emails-list').replaceChildren();
    $('events-list').replaceChildren();
    $('alerts-list').replaceChildren();
    $('auth-status').textContent = '';
    $('wrap-status').textContent = '';
    $('alert-status').textContent = '';
    $('emails-status').textContent = '';
    $('btn-refresh').hidden = true;
    $('btn-logout').hidden = true;
    $('btn-push').hidden = true;
    $('btn-push').textContent = 'Enable Tab Notifications';
    $('stream-badge').hidden = true;
    $('plan-badge').textContent = 'Signed out';
    $('plan-badge').className = 'pill';
  }

  $('form-connect').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = $('api-key-input').value.trim();
    if (!val.startsWith('rb_live_')) {
      $('auth-status').textContent = 'Enter a valid rb_live_... API key.';
      return;
    }
    const btn = $('btn-connect');
    btn.disabled = true;
    storeKey(val, $('remember-key').checked);
    $('auth-status').textContent = 'Verifying key...';
    try {
      await enterSignedIn();
      $('auth-status').textContent = '';
    } catch (err) {
      exitSignedOut();
      $('auth-status').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  $('form-register').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (capabilities.registration_open === false) return;
    const btn = $('btn-create-account');
    btn.disabled = true;
    $('auth-status').textContent = 'Creating account...';
    try {
      const label = $('register-label').value.trim();
      const created = await api('/v1/register', {
        method: 'POST',
        body: JSON.stringify(label ? { label } : {}),
      });
      storeKey(created.api_key, false);
      $('new-key-value').textContent = created.api_key;
      $('new-key-banner').hidden = false;
      $('auth-status').textContent = '';
      await enterSignedIn();
    } catch (err) {
      $('auth-status').textContent = err.message;
    } finally {
      btn.disabled = capabilities.registration_open === false;
    }
  });

  $('btn-copy-new-key').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('new-key-value').textContent || '');
      $('btn-copy-new-key').textContent = 'Copied';
      $('new-key-status').textContent = '';
    } catch {
      $('new-key-status').textContent = 'Select and copy the text shown above.';
    }
  });

  $('btn-logout').addEventListener('click', exitSignedOut);
  $('btn-refresh').addEventListener('click', () => refreshAll().catch(() => undefined));
  $('filter-human').addEventListener('change', () => {
    lastSeenEventMs = 0;
    seenEventIds = new Set();
    refreshAll().catch(() => undefined);
  });

  $('btn-push').addEventListener('click', async () => {
    if (!('Notification' in window)) return;
    const perm = await Notification.requestPermission();
    pushEnabled = perm === 'granted';
    $('btn-push').textContent = pushEnabled ? 'Tab Notifications On' : 'Notifications Blocked by Browser';
  });

  $('alert-channel').addEventListener('change', updateAlertChannelUI);

  $('form-add-alert').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (capabilities.outbound_alerts === false) return;
    const ch = $('alert-channel').value;
    const dest = $('alert-dest').value.trim();
    const secret = $('alert-secret').value.trim();
    const cooldown = Number($('alert-cooldown').value || '15');
    const humanOnly = $('alert-human-only').checked;
    if (!dest) {
      $('alert-status').textContent = 'Destination is required.';
      return;
    }
    const btn = $('btn-add-alert');
    btn.disabled = true;
    $('alert-status').textContent = 'Configuring channel...';
    try {
      const created = await api('/v1/alerts', {
        method: 'POST',
        body: JSON.stringify({
          channel: ch,
          destination: dest,
          human_only: humanOnly,
          cooldown_minutes: Number.isFinite(cooldown) ? cooldown : 15,
          ...(ch === 'webhook' && secret ? { secret } : {}),
        }),
      });
      $('alert-dest').value = '';
      $('alert-secret').value = '';
      $('alert-status').textContent = created.verified
        ? 'Notification channel active.'
        : 'Verification email sent. Check your inbox and click the confirmation link to activate.';
      await refreshAlerts();
    } catch (err) {
      $('alert-status').textContent = err.message;
    } finally {
      btn.disabled = capabilities.outbound_alerts === false;
    }
  });

  $('form-wrap').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('wrap-body').value.trim();
    if (!text) {
      $('wrap-status').textContent = 'Provide email text or HTML.';
      return;
    }
    const format = $('wrap-format').value;
    const selfOpenRaw = Number($('wrap-self-open').value);
    const selfOpenSeconds = Number.isFinite(selfOpenRaw)
      ? Math.min(300, Math.max(0, Math.round(selfOpenRaw)))
      : 5;
    const btn = $('btn-wrap');
    btn.disabled = true;
    $('wrap-status').textContent = 'Wrapping...';
    try {
      const res = await api('/v1/track', {
        method: 'POST',
        body: JSON.stringify({
          ...(format === 'html' ? { html: text } : { text }),
          subject: $('wrap-subject').value.trim() || undefined,
          recipient_hint: $('wrap-recipient').value.trim() || undefined,
          pixel_mode: $('wrap-mode').value,
          track_clicks: $('wrap-clicks').checked,
          self_open_window_seconds: selfOpenSeconds,
        }),
      });
      lastWrappedHtml = res.tracked_html;
      $('wrap-output').textContent = 'Email ID: ' + res.email_id + '\nLinks tracked: ' + (res.tracked_links ? res.tracked_links.length : 0) + '\n\n' + res.tracked_html;
      $('wrap-output').hidden = false;
      $('btn-copy-wrapped').hidden = false;
      $('wrap-status').textContent = 'Wrapped ready for HTML send.';
      await refreshAll();
    } catch (err) {
      $('wrap-status').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  $('btn-copy-wrapped').addEventListener('click', async () => {
    if (!lastWrappedHtml) return;
    try {
      await navigator.clipboard.writeText(lastWrappedHtml);
      $('wrap-status').textContent = 'Tracked HTML copied.';
    } catch {
      $('wrap-status').textContent = 'Select and copy the text shown above.';
    }
  });

  updateAlertChannelUI();
  loadPreAuthCapabilities();
  if (apiKey) {
    enterSignedIn().catch(() => exitSignedOut());
  }
})();`;
