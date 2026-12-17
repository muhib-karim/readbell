const header = document.getElementById('site-header');
function syncHeaderScroll() {
  if (!header) return;
  header.classList.toggle('is-scrolled', window.scrollY > 8);
}
window.addEventListener('scroll', syncHeaderScroll, { passive: true });
syncHeaderScroll();

// Accessible Tabs (Modern Web Guidance)
const tablist = document.querySelector('[role="tablist"]');
const tabs = tablist ? Array.from(tablist.querySelectorAll('[role="tab"]')) : [];
const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));

function activateTab(nextTab, moveFocus = false) {
  for (const tab of tabs) {
    const selected = tab === nextTab;
    tab.setAttribute('aria-selected', String(selected));
    tab.toggleAttribute('focusgroupstart', selected);
    tab.setAttribute('tabindex', selected ? '0' : '-1');
  }

  for (const panel of panels) {
    const isTarget = panel.getAttribute('aria-labelledby') === nextTab.id;
    if (isTarget) {
      panel.removeAttribute('hidden');
      panel.setAttribute('tabindex', '0');
    } else {
      panel.setAttribute('hidden', 'until-found');
      panel.removeAttribute('tabindex');
    }
  }

  nextTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (moveFocus) {
    nextTab.focus();
  }
}

if (tabs.length > 0) {
  const initial = tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0];
  activateTab(initial, false);

  for (const tab of tabs) {
    tab.addEventListener('click', () => activateTab(tab, true));
    tab.addEventListener('focus', () => activateTab(tab, false));
    tab.addEventListener('keydown', (event) => {
      const idx = tabs.indexOf(tab);
      let nextIdx = -1;
      if (event.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') nextIdx = 0;
      else if (event.key === 'End') nextIdx = tabs.length - 1;

      if (nextIdx !== -1) {
        event.preventDefault();
        activateTab(tabs[nextIdx], true);
      }
    });
  }

  for (const panel of panels) {
    panel.addEventListener('beforematch', () => {
      const ownerId = panel.getAttribute('aria-labelledby');
      const owner = tabs.find((t) => t.id === ownerId);
      if (owner) activateTab(owner, false);
    });
  }

  // Horizontal scroll edge fade hint when tabs overflow on mobile
  if (tablist && tabs.length > 1) {
    const firstTab = tabs[0];
    const lastTab = tabs[tabs.length - 1];
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio } of entries) {
          tablist.classList.toggle(
            target === firstTab ? 'more-start' : 'more-end',
            intersectionRatio < 1
          );
        }
      },
      { root: tablist, threshold: 1, rootMargin: '1px' }
    );
    observer.observe(firstTab);
    observer.observe(lastTab);
  }
}

// Accessible Copy Buttons (Invoker Commands + Fallback + VoiceOver dedup)
const copyTimers = new WeakMap();
let lastCopyMessage = '';

function reportCopy(button, ok) {
  const tip = button.nextElementSibling;
  clearTimeout(copyTimers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');

  let message = ok ? 'Copied' : 'Copy failed';
  if (message === lastCopyMessage) {
    message += '\u00A0';
  }
  lastCopyMessage = message;

  if (tip) tip.textContent = '';
  void button.offsetWidth;
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  requestAnimationFrame(() => {
    if (tip) tip.textContent = message;
  });

  copyTimers.set(
    button,
    setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      if (tip) tip.textContent = '';
    }, 2000)
  );
}

function legacyCopyText(text) {
  const previousFocus = document.activeElement;
  const field = Object.assign(document.createElement('textarea'), { value: text });
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus({ preventScroll: true });
    }
  }
}

async function copyTarget(button, target) {
  const text = target.innerText.trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    reportCopy(button, true);
  } catch {
    if (legacyCopyText(text)) {
      reportCopy(button, true);
    } else {
      reportCopy(button, false);
    }
  }
}

document.addEventListener(
  'command',
  (event) => {
    if (typeof event.command === 'string' && event.command.startsWith('--copy')) {
      if (event.source && event.target) {
        copyTarget(event.source, event.target);
      }
    }
  },
  true
);

if (!('CommandEvent' in window)) {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    const button = event.target.closest('button[command^="--copy"]');
    if (!button) return;
    const targetId = button.getAttribute('commandfor');
    const target = targetId ? document.getElementById(targetId) : null;
    if (target) copyTarget(button, target);
  });
}

// Interactive Signal Simulator
const SCENARIOS = {
  human: {
    tone: 'accent',
    status: 'Classified signal: human_likely (high confidence)',
    push: 'Telegram + ntfy / "Q3 Proposal" (alice@example.com) opened [high confidence, desktop, open #1]',
    json: {
      event: 'email.opened',
      classification: 'human_likely',
      confidence: 'high',
      device: 'desktop',
      via: 'direct',
      recipient_hint: 'alice@example.com',
      subject: 'Q3 Proposal',
      provider_hint: 'proton',
      human_open_count: 1,
    },
  },
  mpp: {
    tone: 'muted',
    status: 'Classified signal: apple_mpp_prefetch (suppressed from alerts)',
    push: 'Suppressed / human_only alert rules filter Apple Mail Privacy Protection preloads so your phone stays silent.',
    json: {
      event: 'email.opened',
      classification: 'apple_mpp_prefetch',
      confidence: 'low',
      device: 'proxy',
      via: 'apple_mpp_proxy',
      reason: 'Matched Apple Mail Privacy Protection prefetch signature',
      alert_dispatched: false,
    },
  },
  scanner: {
    tone: 'muted',
    status: 'Classified signal: security_scanner (suppressed from alerts)',
    push: 'Suppressed / Microsoft Safe Links and Proofpoint prefetches are logged for audit without waking your agent.',
    json: {
      event: 'email.opened',
      classification: 'security_scanner',
      confidence: 'low',
      device: 'bot',
      via: 'scanner',
      reason: 'Matched automated link or image security scanner signature',
      alert_dispatched: false,
    },
  },
  reopened: {
    tone: 'amber',
    status: 'Follow-up trigger: email.reopened_after_silence',
    push: 'Agent Webhook + Telegram / "Q3 Proposal" (alice@example.com) reopened after 74h of silence',
    json: {
      event: 'email.reopened_after_silence',
      classification: 'human_likely',
      confidence: 'high',
      device: 'mobile',
      via: 'direct',
      silence_hours: 74,
      human_open_count: 2,
      alert_dispatched: true,
    },
  },
  timeout: {
    tone: 'amber',
    status: 'Follow-up trigger: email.unopened_timeout',
    push: 'Agent Wakeup / "Q3 Proposal" (alice@example.com) still unopened and unanswered after 72h',
    json: {
      event: 'email.unopened_timeout',
      classification: 'human_likely',
      confidence: 'high',
      via: 'scheduler',
      unopened_timeout_hours: 72,
      replied_at: null,
      alert_dispatched: true,
    },
  },
};

const scenarioButtons = Array.from(document.querySelectorAll('.scenario-item'));
const simStatusLabel = document.getElementById('sim-status-label');
const simJsonOutput = document.getElementById('sim-json-output');
const simPushOutput = document.getElementById('sim-push-output');

function selectScenario(key) {
  const data = SCENARIOS[key];
  if (!data) return;

  for (const btn of scenarioButtons) {
    const active = btn.getAttribute('data-scenario') === key;
    btn.setAttribute('aria-checked', String(active));
    btn.setAttribute('tabindex', active ? '0' : '-1');
  }
  if (simStatusLabel) {
    simStatusLabel.textContent = data.status;
    simStatusLabel.setAttribute('data-tone', data.tone);
  }
  if (simJsonOutput) simJsonOutput.textContent = JSON.stringify(data.json, null, 2);
  if (simPushOutput) simPushOutput.textContent = data.push;
}

if (scenarioButtons.length > 0) {
  selectScenario('human');
  for (const btn of scenarioButtons) {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-scenario');
      if (key) selectScenario(key);
    });
    btn.addEventListener('keydown', (event) => {
      const idx = scenarioButtons.indexOf(btn);
      let nextIdx = -1;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        nextIdx = (idx + 1) % scenarioButtons.length;
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        nextIdx = (idx - 1 + scenarioButtons.length) % scenarioButtons.length;
      }
      if (nextIdx !== -1) {
        event.preventDefault();
        const nextBtn = scenarioButtons[nextIdx];
        const key = nextBtn.getAttribute('data-scenario');
        if (key) selectScenario(key);
        nextBtn.focus();
      }
    });
  }
}
