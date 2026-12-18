import { createServer, type Server } from 'node:http';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as axeModule from '@axe-core/playwright';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import type { Finding, JourneyResult, WebPersonaReport } from './types.js';

interface PersonaConfig {
  id: string;
  browser: 'chromium' | 'firefox' | 'webkit';
  viewport: { width: number; height: number };
  colorScheme: 'light' | 'dark';
  locale: string;
  dir: 'ltr' | 'rtl';
  textScalePct: number;
  reducedMotion: 'reduce' | 'no-preference';
  degradedNetwork: boolean;
  mobileInput: boolean;
  runAxe: boolean;
  keyboardOnly: boolean;
}

const PERSONAS: Record<string, PersonaConfig> = {
  'desktop-dark-chromium': {
    id: 'desktop-dark-chromium',
    browser: 'chromium',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    locale: 'en-US',
    dir: 'ltr',
    textScalePct: 100,
    reducedMotion: 'no-preference',
    degradedNetwork: false,
    mobileInput: false,
    runAxe: true,
    keyboardOnly: false,
  },
  'desktop-light-firefox': {
    id: 'desktop-light-firefox',
    browser: 'firefox',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    locale: 'en-US',
    dir: 'ltr',
    textScalePct: 100,
    reducedMotion: 'no-preference',
    degradedNetwork: false,
    mobileInput: false,
    runAxe: true,
    keyboardOnly: true,
  },
  'mobile-dark-webkit': {
    id: 'mobile-dark-webkit',
    browser: 'webkit',
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    locale: 'en-US',
    dir: 'ltr',
    textScalePct: 100,
    reducedMotion: 'no-preference',
    degradedNetwork: false,
    mobileInput: true,
    runAxe: true,
    keyboardOnly: false,
  },
  'mobile-rtl-ar-chromium': {
    id: 'mobile-rtl-ar-chromium',
    browser: 'chromium',
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    locale: 'ar-SA',
    dir: 'rtl',
    textScalePct: 100,
    reducedMotion: 'no-preference',
    degradedNetwork: false,
    mobileInput: true,
    runAxe: false,
    keyboardOnly: false,
  },
  'a11y-large-text-chromium': {
    id: 'a11y-large-text-chromium',
    browser: 'chromium',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    locale: 'en-US',
    dir: 'ltr',
    textScalePct: 200,
    reducedMotion: 'reduce',
    degradedNetwork: false,
    mobileInput: false,
    runAxe: true,
    keyboardOnly: true,
  },
  'degraded-network-chromium': {
    id: 'degraded-network-chromium',
    browser: 'chromium',
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    locale: 'en-US',
    dir: 'ltr',
    textScalePct: 100,
    reducedMotion: 'no-preference',
    degradedNetwork: true,
    mobileInput: true,
    runAxe: false,
    keyboardOnly: false,
  },
  'desktop-de-firefox': {
    id: 'desktop-de-firefox',
    browser: 'firefox',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    locale: 'de-DE',
    dir: 'ltr',
    textScalePct: 100,
    reducedMotion: 'no-preference',
    degradedNetwork: false,
    mobileInput: false,
    runAxe: true,
    keyboardOnly: false,
  },
  'mobile-ja-webkit': {
    id: 'mobile-ja-webkit',
    browser: 'webkit',
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    locale: 'ja-JP',
    dir: 'ltr',
    textScalePct: 100,
    reducedMotion: 'no-preference',
    degradedNetwork: false,
    mobileInput: true,
    runAxe: false,
    keyboardOnly: false,
  },
};

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function startDocsServer(docsRoot: string): Promise<{ server: Server; url: string }> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = resolve(docsRoot, rel);
      if (!fullPath.startsWith(resolve(docsRoot))) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }
      try {
        const st = statSync(fullPath);
        const targetFile = st.isDirectory() ? join(fullPath, 'index.html') : fullPath;
        const body = readFileSync(targetFile);
        const mime = MIME_TYPES[extname(targetFile)] ?? 'application/octet-stream';
        res.statusCode = 200;
        res.setHeader('Content-Type', mime);
        res.end(body);
      } catch {
        res.statusCode = 404;
        res.end('Not found');
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind docs server'));
        return;
      }
      resolvePromise({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function getAxeBuilderCtor() {
  const mod = axeModule as unknown as {
    AxeBuilder?: new (opts: { page: Page }) => {
      withTags(tags: string[]): { analyze(): Promise<{ violations: Array<{ id: string; impact?: string | null; help: string; nodes: Array<{ target: unknown[] }> }> }> };
    };
    default?: {
      AxeBuilder?: new (opts: { page: Page }) => {
        withTags(tags: string[]): { analyze(): Promise<{ violations: Array<{ id: string; impact?: string | null; help: string; nodes: Array<{ target: unknown[] }> }> }> };
      };
    };
  };
  return (
    mod.AxeBuilder ??
    mod.default?.AxeBuilder ??
    (mod.default as unknown as typeof mod.AxeBuilder)
  );
}

async function main() {
  const startedAt = Date.now();
  const personaId = process.env.PERSONA_ID?.trim() || 'desktop-dark-chromium';
  const persona = PERSONAS[personaId];
  if (!persona) {
    throw new Error(`Unknown PERSONA_ID: ${personaId}`);
  }

  const artifactsDir = resolve(
    fileURLToPath(new URL('../artifacts', import.meta.url))
  );
  const videoDir = join(artifactsDir, 'videos', persona.id);
  mkdirSync(artifactsDir, { recursive: true });
  mkdirSync(videoDir, { recursive: true });

  const docsDir = resolve(fileURLToPath(new URL('../../docs', import.meta.url)));
  let staticServer: Server | null = null;
  let baseUrl = process.env.PREVIEW_URL?.trim().replace(/\/+$/, '') || '';
  if (!baseUrl) {
    const started = await startDocsServer(docsDir);
    staticServer = started.server;
    baseUrl = started.url;
  }

  const readbellApiUrl = process.env.READBELL_URL?.trim().replace(/\/+$/, '') || '';

  const report: WebPersonaReport = {
    kind: 'web',
    persona_id: persona.id,
    browser: persona.browser,
    viewport: persona.viewport,
    color_scheme: persona.colorScheme,
    locale: persona.locale,
    dir: persona.dir,
    text_scale_pct: persona.textScalePct,
    reduced_motion: persona.reducedMotion,
    degraded_network: persona.degradedNetwork,
    completed: false,
    journeys: [],
    findings: [],
    console_errors: [],
    page_errors: [],
    failed_local_requests: [],
    screenshots: [],
    duration_ms: 0,
  };

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let traceSaved = false;

  const pushFinding = (f: Omit<Finding, 'id' | 'surface' | 'persona'>) => {
    report.findings.push({
      id: `${persona.id}-${report.findings.length + 1}`,
      surface: 'web-docs',
      persona: persona.id,
      ...f,
    });
  };

  const runJourney = async (name: string, fn: () => Promise<string | void>) => {
    const t0 = Date.now();
    try {
      const notes = await fn();
      report.journeys.push({
        name,
        passed: true,
        duration_ms: Date.now() - t0,
        notes: notes || undefined,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      report.journeys.push({
        name,
        passed: false,
        duration_ms: Date.now() - t0,
        notes: msg,
      });
      pushFinding({
        category: 'functional',
        severity: 'high',
        confidence: 'high',
        title: `Journey failed: ${name}`,
        detail: msg,
      });
    }
  };

  try {
    const launcher =
      persona.browser === 'firefox'
        ? firefox
        : persona.browser === 'webkit'
          ? webkit
          : chromium;

    browser = await launcher.launch();
    context = await browser.newContext({
      viewport: persona.viewport,
      colorScheme: persona.colorScheme,
      locale: persona.locale,
      reducedMotion: persona.reducedMotion,
      hasTouch: persona.mobileInput,
      ...(persona.browser !== 'firefox' && persona.mobileInput
        ? { isMobile: true }
        : {}),
      recordVideo: { dir: videoDir, size: persona.viewport },
    });

    if (persona.browser === 'chromium') {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
        origin: new URL(baseUrl).origin,
      });
    }

    await context.tracing.start({ screenshots: true, snapshots: true });
    const page = await context.newPage();

    if (persona.dir === 'rtl' || persona.textScalePct !== 100) {
      const dirExpr =
        persona.dir === 'rtl'
          ? "document.documentElement.setAttribute('dir', 'rtl'); document.documentElement.setAttribute('lang', 'ar');"
          : '';
      const scaleExpr =
        persona.textScalePct !== 100
          ? `document.documentElement.style.fontSize = '${persona.textScalePct}%';`
          : '';
      await page.addInitScript(
        `(() => {
          const run = () => { ${dirExpr} ${scaleExpr} };
          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', run);
          } else {
            run();
          }
        })();`
      );
    }

    if (persona.degradedNetwork) {
      await page.route('**/*', async (route) => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith(baseUrl)) {
          await new Promise((r) => setTimeout(r, 120));
          await route.continue();
          return;
        }
        await route.abort();
      });
    }

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        // Degraded-network persona intentionally aborts third-party CDN resources
        if (persona.degradedNetwork && (txt.includes('ERR_FAILED') || txt.includes('fonts.googleapis.com') || txt.includes('fonts.gstatic.com'))) return;
        report.console_errors.push(txt);
      }
    });
    page.on('pageerror', (err) => {
      report.page_errors.push(String(err));
    });
    page.on('requestfailed', (req) => {
      const reqUrl = req.url();
      if (reqUrl.startsWith(baseUrl)) {
        report.failed_local_requests.push(
          `${reqUrl} (${req.failure()?.errorText ?? 'failed'})`
        );
      }
    });

    const saveShot = async (suffix: string) => {
      const shotPath = join(artifactsDir, `web-${persona.id}-${suffix}.png`);
      await page.screenshot({ path: shotPath, fullPage: false });
      report.screenshots.push(shotPath);
    };

    // Journey 1: Initial load, layout overflow, navigation integrity, onboarding docs + history
    await runJourney('onboarding-and-docs-navigation', async () => {
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page
        .evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))]))
        .catch(() => undefined);
      await page.waitForTimeout(250);

      const heroVisible = await page.locator('h1').isVisible();
      const ctaVisible = await page.locator('a.btn-primary').first().isVisible();
      if (!heroVisible || !ctaVisible) {
        throw new Error('Hero headline or primary CTA is not visible on initial load');
      }

      const layoutAudit = await page.evaluate(() => {
        const overflowX =
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth;
        const navLinks = Array.from(document.querySelectorAll('.site-nav a')).filter(
          (el) => {
            const st = getComputedStyle(el);
            return st.display !== 'none' && st.visibility !== 'hidden';
          }
        );
        const navRects = navLinks.map((el) => {
          const r = el.getBoundingClientRect();
          const fontSizePx = parseFloat(getComputedStyle(el).fontSize) || 14;
          return {
            text: el.textContent?.trim() ?? '',
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
            height: r.height,
            maxSingleLineHeight: fontSizePx * 1.9,
          };
        });
        const clippedNav = navRects.filter(
          (r) =>
            r.left < 0 ||
            r.right > window.innerWidth + 1 ||
            r.height > r.maxSingleLineHeight
        );
        const brandRect = document
          .querySelector('.brand')
          ?.getBoundingClientRect();
        const navOverlapBrand =
          brandRect &&
          navRects.some((r) => {
            const overlapX =
              Math.min(r.right, brandRect.right) - Math.max(r.left, brandRect.left);
            const overlapY =
              Math.min(r.bottom, brandRect.bottom) - Math.max(r.top, brandRect.top);
            return overlapX > 1 && overlapY > 1;
          });

        const overflowingButtons = Array.from(
          document.querySelectorAll('a.btn-primary, a.link-action, button')
        )
          .filter((el) => getComputedStyle(el).display !== 'none')
          .map((el) => ({
            text: el.textContent?.trim() ?? '',
            sw: (el as HTMLElement).scrollWidth,
            cw: (el as HTMLElement).clientWidth,
            rectRight: el.getBoundingClientRect().right,
          }))
          .filter((x) => x.rectRight > window.innerWidth + 1);

        return {
          overflowX,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          clippedNav,
          navOverlapBrand: Boolean(navOverlapBrand),
          overflowingButtons,
        };
      });

      if (layoutAudit.overflowX) {
        pushFinding({
          category: 'layout',
          severity: 'high',
          confidence: 'high',
          title: 'Horizontal page overflow detected',
          detail: `scrollWidth (${layoutAudit.scrollWidth}px) exceeds clientWidth (${layoutAudit.clientWidth}px) at ${persona.viewport.width}px (${persona.textScalePct}% text scale, ${persona.dir}).`,
          repro: `Open ${baseUrl} with viewport ${persona.viewport.width}x${persona.viewport.height}, dir=${persona.dir}, fontSize=${persona.textScalePct}%.`,
        });
      }

      if (layoutAudit.clippedNav.length > 0 || layoutAudit.navOverlapBrand) {
        pushFinding({
          category: 'layout',
          severity: 'high',
          confidence: 'high',
          title: 'Top navigation clips, wraps, or overlaps brand wordmark',
          detail: JSON.stringify(layoutAudit),
        });
      }

      if (layoutAudit.overflowingButtons.length > 0) {
        pushFinding({
          category: 'layout',
          severity: 'high',
          confidence: 'high',
          title: 'Interactive control overflows viewport edge',
          detail: JSON.stringify(layoutAudit.overflowingButtons),
        });
      }

      await saveShot('hero');

      // Navigate to onboarding docs (llms.txt and SKILL.md) via real footer links and Back button
      await page.locator('footer a[href="llms.txt"]').click();
      await page.waitForLoadState('domcontentloaded');
      const llmsText = await page.locator('body').innerText();
      if (!llmsText.includes('readbell_register') || !llmsText.includes('is_html: true')) {
        throw new Error('llms.txt missing required agent onboarding instructions');
      }
      await page.goBack({ waitUntil: 'domcontentloaded' });

      await page.locator('footer a[href="SKILL.md"]').click();
      await page.waitForLoadState('domcontentloaded');
      const skillText = await page.locator('body').innerText();
      if (!skillText.includes('readbell_wrap_email')) {
        throw new Error('SKILL.md missing readbell_wrap_email guidance');
      }
      await page.goBack({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(150);
    });

    // Journey 2: Workbench tabs + keyboard/touch switching + clipboard copy
    await runJourney('workbench-tabs-and-copy', async () => {
      const expectedTabs = [
        { id: 'tab-prompt', marker: 'llms.txt' },
        { id: 'tab-mcp', marker: 'mcpServers' },
        { id: 'tab-rest', marker: '/v1/track' },
        { id: 'tab-cloudflare', marker: 'wrangler' },
        { id: 'tab-docker', marker: 'docker compose' },
      ];

      await page.locator('#workbench').scrollIntoViewIfNeeded();

      if (persona.keyboardOnly) {
        await page.locator('#tab-prompt').focus();
        for (let i = 0; i < expectedTabs.length; i += 1) {
          if (i > 0) {
            await page.keyboard.press('ArrowRight');
          }
          await page.waitForTimeout(100);
          const tab = expectedTabs[i]!;
          const selected = await page.locator(`#${tab.id}`).getAttribute('aria-selected');
          if (selected !== 'true') {
            throw new Error(`Keyboard ArrowRight did not select ${tab.id}`);
          }
          const panelText = await page
            .locator(`[role="tabpanel"][aria-labelledby="${tab.id}"]`)
            .innerText();
          if (!panelText.includes(tab.marker)) {
            throw new Error(`Tab panel ${tab.id} missing expected snippet marker ${tab.marker}`);
          }
        }
        await page.keyboard.press('Home');
        await page.waitForTimeout(100);
      } else {
        for (const tab of expectedTabs) {
          const btn = page.locator(`#${tab.id}`);
          await btn.scrollIntoViewIfNeeded();
          if (persona.mobileInput) {
            await btn.tap();
          } else {
            await btn.click();
          }
          await page.waitForTimeout(100);
          const visible = await page
            .locator(`[role="tabpanel"][aria-labelledby="${tab.id}"]`)
            .isVisible();
          const panelText = await page
            .locator(`[role="tabpanel"][aria-labelledby="${tab.id}"]`)
            .innerText();
          if (!visible || !panelText.includes(tab.marker)) {
            throw new Error(`Tab ${tab.id} failed to render expected panel content`);
          }
        }
        await page.locator('#tab-prompt').click();
        await page.waitForTimeout(100);
      }

      // Click copy button in active panel and verify live feedback
      const activePanel = page.locator('[role="tabpanel"][aria-labelledby="tab-prompt"]');
      const copyBtn = activePanel.locator('button[command^="--copy"]');
      const copyFullyVisible = await copyBtn.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const workbench = button.closest('.workbench')?.getBoundingClientRect();
        const code = button.closest('.code-stage')?.getBoundingClientRect();
        if (!workbench || !code || box.width <= 0 || box.height <= 0) return false;
        const left = Math.max(0, workbench.left, code.left);
        const right = Math.min(document.documentElement.clientWidth, workbench.right, code.right);
        return box.left >= left && box.right <= right;
      });
      if (!copyFullyVisible) {
        throw new Error('The workbench copy button is clipped at the current viewport width');
      }
      if (persona.mobileInput) {
        await copyBtn.tap();
      } else if (persona.keyboardOnly) {
        await copyBtn.press('Space');
      } else {
        await copyBtn.click();
      }
      await page.waitForTimeout(250);

      const copiedAttr = await copyBtn.getAttribute('data-copied');
      const failedAttr = await copyBtn.getAttribute('data-failed');
      const statusText = (
        (await activePanel.locator('[role="status"]').textContent()) ?? ''
      ).trim();

      if (failedAttr !== null || copiedAttr === null || !statusText.startsWith('Copied')) {
        pushFinding({
          category: 'functional',
          severity: 'high',
          confidence: 'high',
          title: 'Copy button failed to copy snippet or announce feedback',
          detail: `data-copied=${String(copiedAttr)}, data-failed=${String(failedAttr)}, status="${statusText}" in ${persona.browser}.`,
          repro: `Click copy button on tab-prompt in ${persona.browser} (${baseUrl}).`,
        });
      }
    });

    // Journey 3: Simulator, Sticky Header, RTL edge check, Roving tabindex, Back/Forward, Axe a11y
    await runJourney('simulator-a11y-rtl-and-history', async () => {
      await page.locator('#signals').scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);

      const headerScrolled = await page.evaluate(() => {
        const hdr = document.getElementById('site-header');
        if (!hdr) return { ok: false, reason: 'missing header' };
        const bg = getComputedStyle(hdr).backgroundColor;
        return {
          ok: hdr.classList.contains('is-scrolled') && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent',
          hasClass: hdr.classList.contains('is-scrolled'),
          bg,
        };
      });
      if (!headerScrolled.ok) {
        pushFinding({
          category: 'ux',
          severity: 'medium',
          confidence: 'high',
          title: 'Sticky header missing opaque separation while scrolled',
          detail: JSON.stringify(headerScrolled),
        });
      }

      const scenarios = [
        { key: 'mpp', expected: 'apple_mpp_prefetch', tone: 'muted' },
        { key: 'scanner', expected: 'security_scanner', tone: 'muted' },
        { key: 'reopened', expected: 'email.reopened_after_silence', tone: 'amber' },
        { key: 'timeout', expected: 'email.unopened_timeout', tone: 'amber' },
        { key: 'human', expected: 'human_likely', tone: 'accent' },
      ];
      for (const s of scenarios) {
        await page.locator(`[data-scenario="${s.key}"]`).click();
        await page.waitForTimeout(80);
        const jsonText = await page.locator('#sim-json-output').innerText();
        const tone = await page.locator('#sim-status-label').getAttribute('data-tone');
        if (!jsonText.includes(s.expected) || tone !== s.tone) {
          throw new Error(
            `Simulator mismatch for ${s.key}: expected ${s.expected} / tone=${s.tone}, got tone=${String(tone)}`
          );
        }
      }
      await page.locator('[data-scenario="reopened"]').click();
      await page.waitForTimeout(100);
      await saveShot('signals');

      // RTL logical border check
      if (persona.dir === 'rtl') {
        const rtlCheck = await page.evaluate(() => {
          const activeRadio = document.querySelector(
            '.scenario-item[aria-checked="true"]'
          );
          if (!activeRadio) return { ok: false, reason: 'missing active radio' };
          const st = getComputedStyle(activeRadio);
          return {
            leftWidth: st.borderLeftWidth,
            rightWidth: st.borderRightWidth,
            leftColor: st.borderLeftColor,
            rightColor: st.borderRightColor,
          };
        });
        if (rtlCheck.rightWidth === '0px' && rtlCheck.leftWidth !== '0px') {
          pushFinding({
            category: 'i18n-rtl',
            severity: 'high',
            confidence: 'high',
            title: 'Active scenario indicator uses physical border-left instead of border-inline-start in RTL',
            detail: `In dir="rtl", the active radio indicator remained on the physical left (${rtlCheck.leftWidth} ${rtlCheck.leftColor}) while border-right is ${rtlCheck.rightWidth}.`,
            repro: 'Set <html dir="rtl"> and inspect .scenario-item[aria-checked="true"] computed borders.',
          });
        }
      }

      // WAI-ARIA radiogroup roving tabindex check
      const rovingAudit = await page.evaluate(() => {
        const radios = Array.from(
          document.querySelectorAll('.scenario-list [role="radio"]')
        );
        const tabStops = radios.map((el) => ({
          key: el.getAttribute('data-scenario'),
          checked: el.getAttribute('aria-checked'),
          tabindexAttr: el.getAttribute('tabindex'),
          effectiveTabIndex: (el as HTMLElement).tabIndex,
        }));
        const zeroCount = tabStops.filter((t) => t.effectiveTabIndex === 0).length;
        return { count: radios.length, zeroCount, tabStops };
      });
      if (rovingAudit.zeroCount !== 1) {
        pushFinding({
          category: 'a11y',
          severity: 'high',
          confidence: 'high',
          title: 'Scenario radiogroup lacks roving tabindex (every radio is a separate Tab stop)',
          detail: `Expected exactly 1 tabbable radio button (tabindex=0) and 4 with tabindex=-1 inside role="radiogroup", found ${rovingAudit.zeroCount} with tabIndex=0.`,
          repro: 'Tab through the signal simulator radiogroup; focus stops on all 5 radio buttons instead of following WAI-ARIA roving tabindex.',
        });
      }

      // Back / Forward anchor history check
      await page.evaluate(() => {
        window.location.hash = '#workbench';
      });
      await page.waitForTimeout(80);
      await page.evaluate(() => {
        window.location.hash = '#compare';
      });
      await page.waitForTimeout(80);
      await page.goBack();
      await page.waitForTimeout(80);
      const afterBack = await page.evaluate(() => window.location.hash);
      await page.goForward();
      await page.waitForTimeout(80);
      const afterForward = await page.evaluate(() => window.location.hash);
      if (afterBack !== '#workbench' || afterForward !== '#compare') {
        throw new Error(
          `History back/forward failed: back=${afterBack}, forward=${afterForward}`
        );
      }

      // Axe WCAG 2.1 A/AA scan
      if (persona.runAxe) {
        const AxeBuilder = getAxeBuilderCtor();
        if (!AxeBuilder) {
          throw new Error('Could not resolve AxeBuilder from @axe-core/playwright');
        }
        const axeResults = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        const serious = axeResults.violations.filter(
          (v) => v.impact === 'critical' || v.impact === 'serious'
        );
        for (const v of serious) {
          pushFinding({
            category: 'a11y',
            severity: 'high',
            confidence: 'high',
            title: `WCAG 2.1 violation: ${v.id} (${v.impact})`,
            detail: `${v.help}. Targets: ${v.nodes
              .slice(0, 3)
              .map((n) => JSON.stringify(n.target))
              .join(', ')}`,
          });
        }
      }
    });

    // Journey 4: Real Recipient Email Rendering & Redirect (when READBELL_URL is set)
    if (readbellApiUrl) {
      await runJourney('recipient-email-pixel-and-link-render', async () => {
        const regRes = await fetch(`${readbellApiUrl}/v1/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: `web-${persona.id}` }),
        });
        if (!regRes.ok) {
          throw new Error(`Register failed with HTTP ${regRes.status}`);
        }
        const reg = (await regRes.json()) as { api_key: string };

        const trackRes = await fetch(`${readbellApiUrl}/v1/track`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${reg.api_key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            html: '<html><body><p>Hi Alice, review the <a href="https://example.org/proposal">proposal</a>.</p></body></html>',
            recipient_hint: 'alice@example.com',
            subject: 'Browser Pixel Journey',
            provider_hint: 'proton',
          }),
        });
        if (!trackRes.ok) {
          throw new Error(`Track failed with HTTP ${trackRes.status}`);
        }
        const tracked = (await trackRes.json()) as {
          email_id: string;
          pixel_url: string;
          tracked_html: string;
        };

        const emailPage = await context!.newPage();

        const pixelResponsePromise = emailPage.waitForResponse(
          (res) => res.url().includes(`/p/${tracked.email_id}.gif`),
          { timeout: 10000 }
        );
        await emailPage.setContent(tracked.tracked_html, {
          waitUntil: 'domcontentloaded',
        });
        const pixelRes = await pixelResponsePromise;
        if (pixelRes.status() !== 200) {
          throw new Error(`Pixel returned HTTP ${pixelRes.status()}`);
        }
        const contentType = pixelRes.headers()['content-type'] ?? '';
        if (!contentType.includes('image/gif')) {
          throw new Error(`Pixel returned unexpected Content-Type: ${contentType}`);
        }

        const pixelBox = await emailPage.locator('img').first().boundingBox();
        // Bounding boxes may round a CSS pixel slightly upward on mobile browsers.
        const pixelLimit = 1 + 0.0001;
        if (pixelBox && (pixelBox.width > pixelLimit || pixelBox.height > pixelLimit)) {
          pushFinding({
            category: 'ux',
            severity: 'high',
            confidence: 'high',
            title: 'Tracking pixel is visibly rendered larger than 1x1px',
            detail: `Pixel bounding box is ${pixelBox.width}x${pixelBox.height}px`,
          });
        }

        const clickResPromise = emailPage.waitForResponse(
          (res) => res.url().includes('/c/'),
          { timeout: 10000 }
        );
        // Prevent external network call to example.org after redirect while letting real /c/:id run
        await emailPage.route('https://example.org/**', async (route) => {
          await route.abort();
        });
        await emailPage.locator('a').first().click().catch(() => undefined);
        const clickRes = await clickResPromise;
        const redirectLoc = clickRes.headers()['location'] ?? '';
        if (clickRes.status() !== 302 || redirectLoc !== 'https://example.org/proposal') {
          throw new Error(
            `Tracked link click returned ${clickRes.status()} -> "${redirectLoc}"`
          );
        }

        const statusRes = await fetch(
          `${readbellApiUrl}/v1/emails/${tracked.email_id}`,
          { headers: { Authorization: `Bearer ${reg.api_key}` } }
        );
        const statusJson = (await statusRes.json()) as { click_count: number };
        if (statusJson.click_count < 1) {
          throw new Error('Click from real browser did not increment email click_count');
        }
        await emailPage.close();
      });
    }

    if (report.console_errors.length > 0) {
      pushFinding({
        category: 'functional',
        severity: 'high',
        confidence: 'high',
        title: `Uncaught console errors (${report.console_errors.length})`,
        detail: report.console_errors.join(' | '),
      });
    }
    if (report.page_errors.length > 0) {
      pushFinding({
        category: 'functional',
        severity: 'high',
        confidence: 'high',
        title: `Uncaught page errors (${report.page_errors.length})`,
        detail: report.page_errors.join(' | '),
      });
    }
    if (report.failed_local_requests.length > 0) {
      pushFinding({
        category: 'network',
        severity: 'high',
        confidence: 'high',
        title: `Failed local asset requests (${report.failed_local_requests.length})`,
        detail: report.failed_local_requests.join(' | '),
      });
    }

    report.completed = report.journeys.every((j) => j.passed);
  } finally {
    if (context) {
      if (!traceSaved) {
        await context.tracing
          .stop({ path: join(artifactsDir, `web-${persona.id}-trace.zip`) })
          .catch(() => undefined);
        traceSaved = true;
      }
      await context.close().catch(() => undefined);
    }
    if (browser) {
      await browser.close().catch(() => undefined);
    }
    if (staticServer) {
      staticServer.close();
    }
  }

  report.duration_ms = Date.now() - startedAt;
  const outFile = join(artifactsDir, `web-${persona.id}.json`);
  writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(
    `[web-persona] ${persona.id}: completed=${report.completed} journeys=${report.journeys.length} findings=${report.findings.length}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
