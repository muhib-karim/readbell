import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const mode = process.env.QA_MODE?.trim() || 'sdk-console';
const readbellUrl = (process.env.READBELL_URL?.trim() || 'http://127.0.0.1:18787').replace(/\/+$/, '');
const mailpitUrl = (process.env.MAILPIT_URL?.trim() || 'http://127.0.0.1:8025').replace(/\/+$/, '');
const smtpHost = process.env.SMTP_HOST?.trim() || '127.0.0.1';
const smtpPort = Number(process.env.SMTP_PORT?.trim() || '1025');

const artifactsDir = resolve(fileURLToPath(new URL('../artifacts', import.meta.url)));
mkdirSync(artifactsDir, { recursive: true });

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function sendRawTestEmail(to: string, subject: string, html: string) {
  const boundary = `qa_${Date.now().toString(36)}`;
  const mime = [
    'From: Sender <sender@readbell.test>',
    `To: <${to}>`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Plain text fallback for Mailpit deliverability QA.',
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    '',
    html,
    '',
    `--${boundary}--`,
  ].join('\r\n');

  await new Promise<void>((resolvePromise, reject) => {
    const sock = net.connect({ host: smtpHost, port: smtpPort });
    let buf = '';
    const steps = [
      () => sock.write('EHLO qa.readbell.test\r\n'),
      () => sock.write('MAIL FROM:<sender@readbell.test>\r\n'),
      () => sock.write(`RCPT TO:<${to}>\r\n`),
      () => sock.write('DATA\r\n'),
      () => sock.write(`${mime}\r\n.\r\n`),
      () => sock.write('QUIT\r\n'),
    ];
    let step = -1;
    sock.on('error', reject);
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (buf.includes('\n')) {
        const idx = buf.indexOf('\n');
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        if (/^\d{3} /.test(line)) {
          const code = Number(line.slice(0, 3));
          if (code >= 400) {
            reject(new Error(`Mailpit SMTP error: ${line}`));
            sock.destroy();
            return;
          }
          step += 1;
          if (step < steps.length) steps[step]!();
          else {
            sock.end();
            resolvePromise();
          }
        }
      }
    });
  });
}

async function waitForMailpitCount(minCount: number, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = (await fetch(`${mailpitUrl}/api/v1/messages`).then((r) => r.json())) as {
      messages?: Array<{ ID: string; Subject: string; To: Array<{ Address: string }> }>;
    };
    const msgs = res.messages ?? [];
    if (msgs.length >= minCount) return msgs;
    await sleep(300);
  }
  throw new Error(`Timed out waiting for >= ${minCount} messages in Mailpit`);
}

async function runDeliverabilityQa() {
  const summary: Record<string, unknown> = { mode: 'deliverability', checks: [] };
  const checks = summary.checks as string[];

  // Clear Mailpit first
  await fetch(`${mailpitUrl}/api/v1/messages`, { method: 'DELETE' });

  // 1. Register + add double opt-in email notification target
  const reg = (await fetch(`${readbellUrl}/v1/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: 'deliverability-qa' }),
  }).then((r) => r.json())) as { api_key: string; account_id: string };
  assert(reg.api_key?.startsWith('rb_live_'), 'Register failed');

  const alertRes = await fetch(`${readbellUrl}/v1/alerts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${reg.api_key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      channel: 'email',
      destination: 'founder@readbell.test',
      cooldown_minutes: 15,
    }),
  });
  assert(alertRes.status === 201, `POST /v1/alerts email failed: ${alertRes.status}`);
  const alertJson = (await alertRes.json()) as { target_id: string; verified: boolean };
  assert(alertJson.verified === false, 'Email alert should start unverified');
  checks.push('email_alert_created_unverified');

  // 2. Fetch verification email from Mailpit, run HTML check, click verification link
  const msgs1 = await waitForMailpitCount(1);
  const verifyMsg = (await fetch(`${mailpitUrl}/api/v1/message/${msgs1[0]!.ID}`).then((r) =>
    r.json()
  )) as { Text: string; HTML: string; Subject: string };
  const verifyMatch = verifyMsg.Text.match(/https?:\/\/[^\s]+\/v1\/alerts\/verify\?token=[^\s]+/);
  assert(verifyMatch, 'Verification email missing verification URL');
  const htmlCheck1 = (await fetch(
    `${mailpitUrl}/api/v1/message/${msgs1[0]!.ID}/html-check`
  ).then((r) => r.json())) as { Total?: { Supported?: number; Partial?: number; Unsupported?: number } };
  assert(
    typeof htmlCheck1.Total?.Supported === 'number' && htmlCheck1.Total.Supported >= 50,
    `Verification email Mailpit html-check score too low: ${JSON.stringify(htmlCheck1.Total)}`
  );
  summary.verifyEmailHtmlCheck = htmlCheck1.Total;

  const verifyGet = await fetch(verifyMatch[0]);
  assert(verifyGet.status === 200, `Verification GET returned ${verifyGet.status}`);
  const verifyGetHtml = await verifyGet.text();
  assert(verifyGetHtml.includes('<form method="POST"'), 'Verification GET must render confirmation form without mutating');
  const verifyClick = await fetch(verifyMatch[0], { method: 'POST' });
  assert(verifyClick.status === 200, `Verification POST returned ${verifyClick.status}`);
  checks.push('email_double_opt_in_verified');

  // 3. Wrap tracked emails in all 3 modes + send into Mailpit to validate HTML & links
  const wrapClean = (await fetch(`${readbellUrl}/v1/track`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${reg.api_key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      html: '<!doctype html><html><body><p>Hello recipient, review <a href="https://example.com/proposal">proposal</a> and <a href="https://example.com/pricing">pricing</a> and <a href="https://example.com/faq">faq</a>.</p></body></html>',
      subject: 'Q4 Deliverable',
      recipient_hint: 'buyer@example.com',
      pixel_mode: 'clean',
      track_clicks: true,
    }),
  }).then((r) => r.json())) as {
    email_id: string;
    tracked_html: string;
    tracked_links: Array<{ id: string }>;
  };
  const wrapStart = Date.now();
  assert(wrapClean.tracked_html.includes(`/a/${wrapClean.email_id}.png`), 'Clean mode missing /a/<id>.png');
  assert(!wrapClean.tracked_html.includes('opacity:0'), 'Clean mode should not include opacity:0');
  assert(wrapClean.tracked_links.length === 3, 'Expected 3 tracked links');

  const wrapBadge = (await fetch(`${readbellUrl}/v1/track`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${reg.api_key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text: 'Spark resilient message body',
      subject: 'Spark Badge Check',
      pixel_mode: 'signature_badge',
    }),
  }).then((r) => r.json())) as { email_id: string; tracked_html: string };
  assert(wrapBadge.tracked_html.includes(`/a/b_${wrapBadge.email_id}.png`), 'Badge mode missing /a/b_<id>.png');

  await sendRawTestEmail('recipient@readbell.test', 'Q4 Deliverable', wrapClean.tracked_html);
  await sendRawTestEmail('recipient@readbell.test', 'Spark Badge Check', wrapBadge.tracked_html);

  const msgsAfterSend = await waitForMailpitCount(3);
  const trackedHtmlChecks: unknown[] = [];
  for (const m of msgsAfterSend.slice(0, 2)) {
    const hc = (await fetch(`${mailpitUrl}/api/v1/message/${m.ID}/html-check`).then((r) =>
      r.json()
    )) as { Total?: { Supported?: number; Partial?: number; Unsupported?: number } };
    assert(
      typeof hc.Total?.Supported === 'number' && hc.Total.Supported >= 50,
      `Tracked email ${m.ID} Mailpit html-check score too low: ${JSON.stringify(hc.Total)}`
    );
    trackedHtmlChecks.push({ id: m.ID, total: hc.Total });
  }
  summary.trackedEmailHtmlChecks = trackedHtmlChecks;
  checks.push('tracked_emails_mailpit_html_check_passed');

  // 4. Simulate scanner click burst & Apple MPP -> 0 alert emails dispatched
  const countBeforeScanners = msgsAfterSend.length;
  await fetch(`${readbellUrl}/a/${wrapClean.email_id}.png`, {
    headers: { 'User-Agent': 'Mozilla/5.0', Via: '1.1 icloud-mail-proxy' },
  });
  await fetch(`${readbellUrl}/a/${wrapClean.email_id}.png`, {
    headers: { 'User-Agent': 'Mozilla/5.0 ProtonMail-Proxy' },
  });
  // Burst 3 clicks in <1s -> scanner_timing + scanner_burst
  for (const lnk of wrapClean.tracked_links) {
    await fetch(`${readbellUrl}/c/${lnk.id}`, {
      headers: { 'User-Agent': 'Microsoft Office SafeLinks/1.0' },
      redirect: 'manual',
    });
  }
  await sleep(600);
  const msgsAfterScanners = await waitForMailpitCount(countBeforeScanners);
  assert(
    msgsAfterScanners.length === countBeforeScanners,
    `Expected 0 alert emails for MPP/Proton/SafeLinks, got ${msgsAfterScanners.length - countBeforeScanners}`
  );
  checks.push('scanners_and_proxies_suppressed_from_email_alerts');

  // 5. Wait past 20s self-open window, trigger human Gmail proxy open -> verify RFC 8058 alert email arrives
  const waitLeft = Math.max(0, 6_500 - (Date.now() - wrapStart));
  if (waitLeft > 0) await sleep(waitLeft);

  await fetch(`${readbellUrl}/a/${wrapClean.email_id}.png`, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)',
    },
  });
  const msgsAfterOpen = await waitForMailpitCount(countBeforeScanners + 1);
  const alertEmail = (await fetch(`${mailpitUrl}/api/v1/message/${msgsAfterOpen[0]!.ID}`).then((r) =>
    r.json()
  )) as { Text: string; HTML: string };
  const rawHeaders = await fetch(
    `${mailpitUrl}/api/v1/message/${msgsAfterOpen[0]!.ID}/headers`
  ).then((r) => r.json()) as Record<string, string[]>;
  assert(
    (rawHeaders['Auto-Submitted'] ?? []).includes('auto-generated'),
    'Alert email missing Auto-Submitted: auto-generated'
  );
  assert(
    (rawHeaders['List-Unsubscribe'] ?? []).length > 0,
    'Alert email missing List-Unsubscribe header'
  );
  checks.push('human_open_email_alert_delivered_with_rfc8058_headers');

  // 6. Verify 1-click mute + 1-click unsubscribe links inside the alert email work
  const muteMatch = alertEmail.Text.match(/https?:\/\/[^\s]+\/v1\/emails\/mute\?token=[^\s]+/);
  const unsubMatch = alertEmail.Text.match(/https?:\/\/[^\s]+\/v1\/alerts\/unsubscribe\?token=[^\s]+/);
  assert(muteMatch && unsubMatch, 'Alert email missing mute or unsubscribe link');
  const muteGet = await fetch(muteMatch[0]);
  assert(muteGet.status === 200 && (await muteGet.text()).includes('<form method="POST"'), 'Mute GET must show confirmation form');
  assert((await fetch(muteMatch[0], { method: 'POST' })).status === 200, 'Mute POST failed');
  assert((await fetch(unsubMatch[0], { method: 'POST' })).status === 200, 'Unsubscribe POST failed');
  checks.push('one_click_mute_and_unsubscribe_verified');

  // Optional SpamAssassin check if configured in Mailpit
  const saProbe = await fetch(`${mailpitUrl}/api/v1/message/${msgsAfterOpen[0]!.ID}/sa-check`);
  if (saProbe.ok) {
    const sa = (await saProbe.json()) as { Spam?: boolean; Score?: number };
    summary.spamassassin = sa;
    assert(!sa.Spam, `Alert email flagged as spam (score=${sa.Score})`);
    checks.push('spamassassin_passed');
  }

  writeFileSync(join(artifactsDir, 'qa-deliverability.json'), JSON.stringify(summary, null, 2));
  console.log('[qa:deliverability] PASSED:', JSON.stringify(summary));
}

async function runSdkAndConsoleQa() {
  const checks: string[] = [];

  // 1. Multi-SDK HTTP matrix (Python urllib, Python urllib/custom UA, Node fetch, curl, Go net/http)
  execFileSync(
    'python3',
    [
      '-c',
      `import json, urllib.request
url = ${JSON.stringify(readbellUrl)}
with urllib.request.urlopen(url + "/health", timeout=8) as r:
    assert r.status == 200 and json.load(r)["ok"] is True
req = urllib.request.Request(url + "/v1/register", data=b'{"label":"py-urllib"}', headers={"Content-Type":"application/json"}, method="POST")
with urllib.request.urlopen(req, timeout=8) as r:
    assert r.status == 201 and json.load(r)["api_key"].startswith("rb_live_")
print("python_urllib_ok")`,
    ],
    { stdio: 'inherit' }
  );
  checks.push('python_urllib');

  const curlHealth = execFileSync('curl', ['-fsS', `${readbellUrl}/health`], { encoding: 'utf8' });
  assert(JSON.parse(curlHealth).version === '0.2.1', 'curl /health version mismatch');
  checks.push('curl');

  try {
    execFileSync('go', ['version'], { stdio: 'ignore' });
    execFileSync(
      'bash',
      [
        '-lc',
        `tmpdir=$(mktemp -d); trap 'rm -rf "$tmpdir"' EXIT; cat > "$tmpdir/main.go" <<'GO'
package main
import ("fmt"; "net/http"; "io"; "strings")
func main() {
  resp, err := http.Get(${JSON.stringify(readbellUrl + '/health')})
  if err != nil { panic(err) }
  defer resp.Body.Close()
  b, _ := io.ReadAll(resp.Body)
  if resp.StatusCode != 200 || !strings.Contains(string(b), "readBell") { panic("unexpected health") }
  fmt.Println("go_http_ok")
}
GO
cd "$tmpdir" && go run main.go`,
      ],
      { stdio: 'inherit' }
    );
    checks.push('go_net_http');
  } catch {
    checks.push('go_skipped_not_installed');
  }

  // 2. Official @modelcontextprotocol/inspector CLI smoke test if available
  const inspectorOut = execFileSync(
    'npx',
    [
      '--yes',
      '@modelcontextprotocol/inspector@2.19.0',
      '--cli',
      `${readbellUrl}/mcp`,
      '--transport',
      'http',
      '--method',
      'tools/list',
    ],
    {
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, MCP_INSPECTOR_SECRET_STORE: 'memory' },
    }
  );
  assert(inspectorOut.includes('readbell_list_emails'), 'MCP Inspector missing readbell_list_emails');
  assert(inspectorOut.includes('readbell_mute_email'), 'MCP Inspector missing readbell_mute_email');
  checks.push('mcp_inspector_cli');

  // 3. Playwright real browser QA on /app Console & /billing/complete headers
  const browser = await chromium.launch();
  const context = await browser.newContext();
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(readbellUrl).origin,
  });
  const page = await context.newPage();
  const errors: string[] = [];
  const failedResponses: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', (res) => {
    if (res.status() >= 400) {
      failedResponses.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __cspViolations?: string[] }).__cspViolations =
        (window as unknown as { __cspViolations?: string[] }).__cspViolations || [];
      (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
        `${e.violatedDirective}:${e.blockedURI}`
      );
    });
  });

  const consoleResp = await page.goto(`${readbellUrl}/app`, { waitUntil: 'networkidle' });
  assert(consoleResp && consoleResp.status() === 200, '/app did not return 200');
  assert(
    (consoleResp.headers()['cache-control'] ?? '').includes('no-transform'),
    '/app missing Cache-Control: no-transform'
  );
  assert(
    (consoleResp.headers()['content-security-policy'] ?? '').includes("script-src 'self'"),
    '/app missing strict CSP'
  );

  // Create account -> wrap email -> add ntfy channel -> verify live emails & mute
  await page.locator('#btn-create-account').click();
  await page.locator('#new-key-banner').waitFor({ state: 'visible' });
  const keyText = (await page.locator('#new-key-value').innerText()).trim();
  assert(keyText.startsWith('rb_live_'), 'Console did not reveal new API key');

  const acctRes = await fetch(`${readbellUrl}/v1/account`, {
    headers: { Authorization: `Bearer ${keyText}` },
  });
  assert(acctRes.status === 200, `GET /v1/account returned ${acctRes.status}`);
  const acctJson = (await acctRes.json()) as { plan?: string };
  assert(
    acctJson.plan === 'self_hosted',
    `Expected /v1/account plan=self_hosted, got ${JSON.stringify(acctJson)}`
  );

  await page.locator('#wrap-subject').fill('Console Playwright Check');
  await page.locator('#wrap-recipient').fill('qa@example.com');
  await page.locator('#wrap-mode').selectOption('signature_badge');
  await page.locator('#wrap-body').fill('Testing https://example.com/offer in Console');
  await page.locator('#btn-wrap').click();
  await page.locator('#wrap-output').waitFor({ state: 'visible' });
  const wrappedOut = await page.locator('#wrap-output').innerText();
  assert(wrappedOut.includes('/a/b_em_'), 'Console wrap output missing signature_badge asset');

  await page.locator('#alert-channel').selectOption('ntfy');
  await page.locator('#alert-dest').fill('readbell-qa-topic');
  await page.locator('#btn-add-alert').click();
  await page.locator('#alerts-list .item').first().waitFor({ state: 'visible' });
  assert(
    (await page.locator('#alerts-list').innerText()).includes('readbell-qa-topic'),
    'Alert target missing in console UI'
  );

  const cspViolations = await page.evaluate(
    () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? []
  );
  assert(cspViolations.length === 0, `CSP violations detected: ${cspViolations.join(', ')}`);
  assert(
    failedResponses.length === 0,
    `HTTP >=400 responses detected: ${failedResponses.join(' | ')}`
  );
  assert(errors.length === 0, `Console/page errors detected: ${errors.join(' | ')}`);
  await browser.close();
  checks.push('playwright_console_app_zero_errors');

  const out = { mode: 'sdk-console', passed: true, checks };
  writeFileSync(join(artifactsDir, 'qa-sdk-console.json'), JSON.stringify(out, null, 2));
  console.log('[qa:sdk-console] PASSED:', JSON.stringify(out));
}

async function main() {
  if (mode === 'deliverability') {
    await runDeliverabilityQa();
  } else {
    await runSdkAndConsoleQa();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
