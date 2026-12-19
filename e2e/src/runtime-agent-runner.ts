import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  Finding,
  JourneyResult,
  RuntimeAgentReport,
  RuntimeParitySnapshot,
} from './types.js';

interface WebhookHit {
  event: string | null;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  parsed: Record<string, unknown>;
  signatureValid: boolean;
}

function startWebhookSink(secret: string): Promise<{
  server: Server;
  url: string;
  hits: WebhookHit[];
}> {
  const hits: WebhookHit[] = [];
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        const ts = (req.headers['x-readbell-timestamp'] as string) ?? '';
        const sig = (req.headers['x-readbell-signature'] as string) ?? '';
        const expected =
          'sha256=' +
          createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(rawBody) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        hits.push({
          event: (req.headers['x-readbell-event'] as string) ?? null,
          timestamp: ts || null,
          signature: sig || null,
          rawBody,
          parsed,
          signatureValid: Boolean(sig) && sig === expected,
        });
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end('{"ok":true}');
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind webhook sink'));
        return;
      }
      resolvePromise({
        server,
        url: `http://127.0.0.1:${addr.port}/webhook`,
        hits,
      });
    });
  });
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const startedAt = Date.now();
  const runtime = process.env.RUNTIME_NAME?.trim() || 'node24-sqlite';
  const baseUrl = (
    process.env.READBELL_URL?.trim() || 'http://127.0.0.1:8787'
  ).replace(/\/+$/, '');
  const ssrfCheckUrl = process.env.SSRF_CHECK_URL?.trim().replace(/\/+$/, '') || '';

  const artifactsDir = resolve(
    fileURLToPath(new URL('../artifacts', import.meta.url))
  );
  mkdirSync(artifactsDir, { recursive: true });

  const webhookSecret = 'e2e_whsec_readbell_parity';
  const sink = await startWebhookSink(webhookSecret);

  const report: RuntimeAgentReport = {
    kind: 'runtime',
    runtime,
    mode: 'self-hosted',
    base_url: baseUrl,
    completed: false,
    journeys: [],
    findings: [],
    parity: null,
    duration_ms: 0,
  };

  const pushFinding = (f: Omit<Finding, 'id' | 'surface' | 'persona'>) => {
    report.findings.push({
      id: `${runtime}-${report.findings.length + 1}`,
      surface: runtime,
      persona: 'autonomous-agent',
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
        title: `Runtime journey failed (${runtime}): ${name}`,
        detail: msg,
      });
    }
  };

  const snapshot: RuntimeParitySnapshot = {
    mcp_tools: [],
    llms_discoverable: false,
    skill_discoverable: false,
    gif_status: 0,
    gif_bytes_length: 0,
    gif_cache_control: '',
    click_redirect_status: 0,
    click_redirect_location: '',
    human_only_classifications: [],
    all_classifications: [],
    webhook_events_received: [],
    webhook_signatures_valid: false,
    replied_cancelled_timeout: false,
    ssrf_blocked_in_prod: !ssrfCheckUrl,
    error_status_codes: {
      unauthorized_track: 0,
      bad_json_track: 0,
      bad_telegram_alert: 0,
      mcp_parse_error_code: 0,
      mcp_unknown_tool_code: 0,
    },
  };

  let isHostedPublic = false;

  try {
    // Journey A: Blind Cold-Start Discovery & Onboarding
    await runJourney('cold-start-discovery', async () => {
      const rootRes = await fetch(`${baseUrl}/`);
      if (!rootRes.ok) throw new Error(`GET / returned ${rootRes.status}`);
      const rootJson = (await rootRes.json()) as {
        llms_txt?: string;
        skill_md?: string;
        mcp?: string;
        registration?: string;
      };
      if (!rootJson.llms_txt || !rootJson.skill_md || !rootJson.mcp) {
        throw new Error('Root discovery document missing llms_txt, skill_md, or mcp URL');
      }
      isHostedPublic = rootJson.registration === 'bounded_public';
      report.mode = isHostedPublic ? 'hosted-public' : 'self-hosted';

      const llmsText = await fetch(rootJson.llms_txt).then((r) => r.text());
      snapshot.llms_discoverable =
        llmsText.includes('/v1/register') &&
        llmsText.includes('/v1/track') &&
        llmsText.includes('is_html: true');

      const skillText = await fetch(rootJson.skill_md).then((r) => r.text());
      snapshot.skill_discoverable =
        skillText.includes('readbell_register') &&
        skillText.includes('readbell_wrap_email') &&
        skillText.includes('readbell_mark_replied');

      if (!snapshot.llms_discoverable || !snapshot.skill_discoverable) {
        pushFinding({
          category: 'onboarding',
          severity: 'high',
          confidence: 'high',
          title: 'Agent cold-start discovery docs incomplete',
          detail: `llms_discoverable=${snapshot.llms_discoverable}, skill_discoverable=${snapshot.skill_discoverable}`,
        });
      }
    });

    if (isHostedPublic) {
      let hostedApiKey = '';

      // Journey B (Hosted Public): Strict 14-request budget (<16/60s rate limit) across API + MCP
      await runJourney('hosted-public-lifecycle-and-security', async () => {
        const regRes = await fetch(`${baseUrl}/v1/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: `agent-${runtime}` }),
        });
        if (regRes.status !== 201) {
          throw new Error(`POST /v1/register returned ${regRes.status}`);
        }
        const reg = (await regRes.json()) as { api_key: string; account_id: string };
        hostedApiKey = reg.api_key;

        const unauthTrack = await fetch(`${baseUrl}/v1/track`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'hello' }),
        });
        snapshot.error_status_codes.unauthorized_track = unauthTrack.status;
        if (unauthTrack.status !== 401) {
          throw new Error(`Expected 401 for unauthenticated POST /v1/track, got ${unauthTrack.status}`);
        }

        const unapprovedAlert = await fetch(`${baseUrl}/v1/alerts`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${hostedApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            channel: 'webhook',
            destination: 'https://callbacks.example.test/hook',
          }),
        });
        snapshot.error_status_codes.bad_telegram_alert = unapprovedAlert.status;
        if (unapprovedAlert.status !== 403) {
          throw new Error(`Expected 403 for unapproved hosted webhook alert, got ${unapprovedAlert.status}`);
        }

        const wrapRes = await fetch(`${baseUrl}/v1/track`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${hostedApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            html: '<p>Hi <a href="https://example.com/pricing">pricing</a> <a href="https://bit.ly/blocked">short</a></p>',
            recipient_hint: 'alice@example.com',
            subject: 'Hosted E2E Proposal',
            provider_hint: 'proton',
          }),
        });
        if (wrapRes.status !== 201) {
          throw new Error(`POST /v1/track returned ${wrapRes.status}`);
        }
        const email1 = (await wrapRes.json()) as {
          email_id: string;
          tracked_html: string;
          tracked_links: Array<{ id: string; original_url: string }>;
        };
        const wrapTime = Date.now();
        if (email1.tracked_links.length !== 1 || email1.tracked_links[0]?.original_url !== 'https://example.com/pricing') {
          throw new Error(`Expected 1 safe tracked link in hosted_public mode, got ${JSON.stringify(email1.tracked_links)}`);
        }
        if (!email1.tracked_html.includes(`/a/${email1.email_id}.png`)) {
          throw new Error('Hosted tracked_html missing clean /a/<id>.png tracking asset');
        }

        const chromeUa =
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';

        // +0s self_open on both /p/ (parity) and /a/ + Apple MPP + Security Scanner
        const px0 = await fetch(`${baseUrl}/p/${email1.email_id}.gif`, {
          headers: { 'User-Agent': chromeUa },
        });
        snapshot.gif_status = px0.status;
        snapshot.gif_bytes_length = new Uint8Array(await px0.arrayBuffer()).byteLength;
        snapshot.gif_cache_control = px0.headers.get('cache-control') ?? '';

        const pngRes = await fetch(`${baseUrl}/a/${email1.email_id}.png`, {
          headers: { 'User-Agent': 'Mozilla/5.0', Via: '1.1 icloud-mail-proxy' },
        });
        if (pngRes.status !== 200 || !(pngRes.headers.get('content-type') ?? '').includes('image/png')) {
          throw new Error(`Expected 200 image/png on /a/${email1.email_id}.png`);
        }
        await fetch(`${baseUrl}/a/${email1.email_id}.png`, {
          headers: { 'User-Agent': 'Microsoft Office SafeLinks/1.0' },
        });

        const remainingWait = Math.max(0, 21_500 - (Date.now() - wrapTime));
        if (remainingWait > 0) {
          await sleep(remainingWait);
        }

        // Real human open + real human click after selfOpenWindowSec
        await fetch(`${baseUrl}/a/${email1.email_id}.png`, {
          headers: { 'User-Agent': chromeUa },
        });
        const clickRes = await fetch(`${baseUrl}/c/${email1.tracked_links[0]!.id}`, {
          headers: { 'User-Agent': chromeUa, 'sec-fetch-user': '?1', 'sec-fetch-mode': 'navigate' },
          redirect: 'manual',
        });
        snapshot.click_redirect_status = clickRes.status;
        snapshot.click_redirect_location = clickRes.headers.get('location') ?? '';
        if (clickRes.status !== 302 || snapshot.click_redirect_location !== 'https://example.com/pricing') {
          throw new Error(`Hosted safe click redirect failed: ${clickRes.status} -> ${snapshot.click_redirect_location}`);
        }

        const humanEventsRes = await fetch(
          `${baseUrl}/v1/events?human_only=true`,
          { headers: { Authorization: `Bearer ${hostedApiKey}` } }
        ).then((r) => r.json()) as { events: Array<{ classification: string }> };

        const allEventsRes = await fetch(
          `${baseUrl}/v1/events?human_only=false`,
          { headers: { Authorization: `Bearer ${hostedApiKey}` } }
        ).then((r) => r.json()) as { events: Array<{ classification: string }> };

        snapshot.human_only_classifications = Array.from(
          new Set(humanEventsRes.events.map((e) => e.classification))
        ).sort();
        snapshot.all_classifications = Array.from(
          new Set(allEventsRes.events.map((e) => e.classification))
        ).sort();

        if (!snapshot.human_only_classifications.includes('human_likely')) {
          throw new Error(`Expected human_likely event, got ${JSON.stringify(snapshot.human_only_classifications)}`);
        }

        const repliedRes = await fetch(`${baseUrl}/v1/emails/${email1.email_id}/replied`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${hostedApiKey}` },
        });
        if (!repliedRes.ok) {
          throw new Error(`POST /v1/emails/${email1.email_id}/replied returned ${repliedRes.status}`);
        }
      });

      // Journey C (Hosted Public): Streamable HTTP MCP Bearer-header enforcement (4 calls, total API calls = 14 < 16 limit)
      await runJourney('hosted-mcp-streamable-http-journey', async () => {
        if (!hostedApiKey) {
          throw new Error('Missing hosted account key from Journey B');
        }
        const mcpPost = async (body: unknown, bearer?: string) => {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
          };
          if (bearer) headers.Authorization = `Bearer ${bearer}`;
          return fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers,
            body: typeof body === 'string' ? body : JSON.stringify(body),
          });
        };

        const listRes = await mcpPost({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
        }).then((r) => r.json()) as { result: { tools: Array<{ name: string }> } };
        snapshot.mcp_tools = listRes.result.tools.map((t) => t.name).sort();
        if (snapshot.mcp_tools.length !== 8 || !snapshot.mcp_tools.includes('readbell_list_emails')) {
          throw new Error(`Expected 8 MCP tools including readbell_list_emails, got ${snapshot.mcp_tools.length} (${snapshot.mcp_tools.join(', ')})`);
        }

        const wrapMcp = await mcpPost(
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
              name: 'readbell_wrap_email',
              arguments: {
                text: 'MCP hosted test',
                track_clicks: false,
              },
            },
          },
          hostedApiKey
        ).then((r) => r.json()) as {
          result: { isError?: boolean; structuredContent?: { email_id: string; tracked_html: string } };
        };
        const emailId = wrapMcp.result.structuredContent?.email_id;
        if (!emailId || !wrapMcp.result.structuredContent?.tracked_html.includes(`/a/${emailId}.png`)) {
          throw new Error('Hosted MCP readbell_wrap_email failed with Bearer header');
        }

        const statusMcp = await mcpPost(
          {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: {
              name: 'readbell_get_email_status',
              arguments: { email_id: emailId },
            },
          },
          hostedApiKey
        ).then((r) => r.json()) as {
          result: { isError?: boolean; structuredContent?: { email_id: string } };
        };
        if (statusMcp.result.structuredContent?.email_id !== emailId) {
          throw new Error('Hosted MCP readbell_get_email_status mismatched email_id');
        }

        // Security check: hosted mode MUST reject api_key in arguments when Bearer header is absent
        const argKeyRejected = await mcpPost({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'readbell_wrap_email',
            arguments: {
              api_key: hostedApiKey,
              text: 'Should be rejected without Bearer header',
            },
          },
        }).then((r) => r.json()) as { result?: { isError?: boolean } };
        if (argKeyRejected.result?.isError !== true) {
          throw new Error('Hosted MCP unexpectedly accepted api_key argument without Bearer header');
        }
      });
    } else {
    // Journey B: Multi-provider REST + noise filter + webhooks + timeouts + error recovery
    await runJourney('rest-lifecycle-noise-webhooks-and-timeouts', async () => {
      const regRes = await fetch(`${baseUrl}/v1/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: `agent-${runtime}` }),
      });
      if (regRes.status !== 201) {
        throw new Error(`POST /v1/register returned ${regRes.status}`);
      }
      const reg = (await regRes.json()) as { api_key: string; account_id: string };

      // Error handling checks
      const unauthTrack = await fetch(`${baseUrl}/v1/track`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'hello' }),
      });
      snapshot.error_status_codes.unauthorized_track = unauthTrack.status;

      const badJsonTrack = await fetch(`${baseUrl}/v1/track`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reg.api_key}`,
          'Content-Type': 'application/json',
        },
        body: '{invalid-json',
      });
      snapshot.error_status_codes.bad_json_track = badJsonTrack.status;

      const badTg = await fetch(`${baseUrl}/v1/alerts`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reg.api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          channel: 'telegram',
          destination: 'missing-colon-format',
        }),
      });
      snapshot.error_status_codes.bad_telegram_alert = badTg.status;

      // Register live signed webhook
      const alertRes = await fetch(`${baseUrl}/v1/alerts`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reg.api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          channel: 'webhook',
          destination: sink.url,
          secret: webhookSecret,
          human_only: true,
        }),
      });
      if (alertRes.status !== 201) {
        throw new Error(`POST /v1/alerts returned ${alertRes.status}`);
      }

      // Wrap Proton plain-text email with tracked link + Composer email with skipped links
      const wrap1Res = await fetch(`${baseUrl}/v1/track`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reg.api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          html: '<p>Hi <a href="https://example.com/pricing">pricing</a> <a href="mailto:alice@example.com">mail</a> <a href="https://example.com/unsub">Unsubscribe</a></p>',
          recipient_hint: 'alice@example.com',
          subject: 'E2E Proposal',
          provider_hint: 'proton',
          unopened_timeout_hours: 48,
        }),
      });
      if (wrap1Res.status !== 201) {
        throw new Error(`POST /v1/track returned ${wrap1Res.status}`);
      }
      const email1 = (await wrap1Res.json()) as {
        email_id: string;
        pixel_url: string;
        tracked_html: string;
        tracked_links: { id: string; tracked_url: string }[];
      };
      const wrapTime = Date.now();
      if (email1.tracked_links.length !== 1) {
        throw new Error(`Expected 1 tracked link, got ${email1.tracked_links.length}`);
      }

      // Wrap email2 (unopened -> stays unopened) and email3 (replied -> timeout cancelled)
      const email2 = (await fetch(`${baseUrl}/v1/track`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reg.api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: 'Follow up thread B',
          subject: 'Unopened thread',
          provider_hint: 'yahoo',
          unopened_timeout_hours: 48,
        }),
      }).then((r) => r.json())) as { email_id: string };

      const email3 = (await fetch(`${baseUrl}/v1/track`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reg.api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: 'Follow up thread C',
          subject: 'Replied thread',
          provider_hint: 'gmail',
          unopened_timeout_hours: 48,
        }),
      }).then((r) => r.json())) as { email_id: string };

      await fetch(`${baseUrl}/v1/emails/${email3.email_id}/replied`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${reg.api_key}` },
      });

      const chromeUa =
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';

      // +0s self-open -> GIF 200, suppressed from webhook
      const px0 = await fetch(`${baseUrl}/p/${email1.email_id}.gif`, {
        headers: { 'User-Agent': chromeUa },
      });
      snapshot.gif_status = px0.status;
      snapshot.gif_bytes_length = new Uint8Array(await px0.arrayBuffer()).byteLength;
      snapshot.gif_cache_control = px0.headers.get('cache-control') ?? '';

      // Apple MPP + Microsoft Safe Links -> suppressed from webhook
      await fetch(`${baseUrl}/p/${email1.email_id}.gif`, {
        headers: { 'User-Agent': 'Mozilla/5.0', Via: '1.1 icloud-mail-proxy' },
      });
      await fetch(`${baseUrl}/p/${email1.email_id}.gif`, {
        headers: { 'User-Agent': 'Microsoft Office SafeLinks/1.0' },
      });

      if (sink.hits.length !== 0) {
        throw new Error(
          `Expected 0 webhook alerts for self_open/MPP/scanner, got ${sink.hits.length}`
        );
      }

      // Wait until > 20s past wrapTime for real wall-clock selfOpenWindowSec expiry
      const remainingWait = Math.max(0, 21_500 - (Date.now() - wrapTime));
      if (remainingWait > 0) {
        await sleep(remainingWait);
      }

      // Real human open + link click
      await fetch(`${baseUrl}/p/${email1.email_id}.gif`, {
        headers: { 'User-Agent': chromeUa },
      });

      const clickRes = await fetch(
        `${baseUrl}/c/${email1.tracked_links[0]!.id}`,
        {
          headers: { 'User-Agent': chromeUa },
          redirect: 'manual',
        }
      );
      snapshot.click_redirect_status = clickRes.status;
      snapshot.click_redirect_location = clickRes.headers.get('location') ?? '';

      // Trigger timeout sweep at +49h
      const cronRes = await fetch(`${baseUrl}/v1/cron/check-timeouts`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reg.api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ now_ms: Date.now() + 49 * 3600_000 }),
      });
      if (!cronRes.ok) {
        throw new Error(`POST /v1/cron/check-timeouts returned ${cronRes.status}`);
      }
      const cronJson = (await cronRes.json()) as {
        processed: number;
        email_ids: string[];
      };
      snapshot.replied_cancelled_timeout =
        cronJson.email_ids.includes(email2.email_id) &&
        !cronJson.email_ids.includes(email3.email_id);

      // Give Cloudflare waitUntil a tiny beat to finish delivering async webhooks
      await sleep(500);

      const humanEventsRes = await fetch(
        `${baseUrl}/v1/events?human_only=true`,
        { headers: { Authorization: `Bearer ${reg.api_key}` } }
      ).then((r) => r.json()) as { events: Array<{ classification: string }> };

      const allEventsRes = await fetch(
        `${baseUrl}/v1/events?human_only=false`,
        { headers: { Authorization: `Bearer ${reg.api_key}` } }
      ).then((r) => r.json()) as { events: Array<{ classification: string }> };

      snapshot.human_only_classifications = Array.from(
        new Set(humanEventsRes.events.map((e) => e.classification))
      ).sort();
      snapshot.all_classifications = Array.from(
        new Set(allEventsRes.events.map((e) => e.classification))
      ).sort();

      snapshot.webhook_events_received = Array.from(
        new Set(sink.hits.map((h) => h.event ?? ''))
      )
        .filter(Boolean)
        .sort();
      snapshot.webhook_signatures_valid =
        sink.hits.length > 0 && sink.hits.every((h) => h.signatureValid);

      if (!snapshot.webhook_signatures_valid) {
        throw new Error('One or more live webhook deliveries lacked valid HMAC signature');
      }
      for (const expectedEv of [
        'email.opened',
        'email.link_clicked',
        'email.hot_interest',
        'email.unopened_timeout',
      ]) {
        if (!snapshot.webhook_events_received.includes(expectedEv)) {
          throw new Error(
            `Missing expected live webhook event ${expectedEv}; received=${JSON.stringify(snapshot.webhook_events_received)}`
          );
        }
      }
    });

    // Journey C: Streamable HTTP MCP full workflow
    await runJourney('mcp-streamable-http-client-journey', async () => {
      const mcpPost = async (body: unknown, bearer?: string) => {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (bearer) headers.Authorization = `Bearer ${bearer}`;
        return fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers,
          body: typeof body === 'string' ? body : JSON.stringify(body),
        });
      };

      const metaRes = await fetch(`${baseUrl}/mcp`);
      if (!metaRes.ok) throw new Error(`GET /mcp returned ${metaRes.status}`);

      const initRes = await mcpPost({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      }).then((r) => r.json()) as { result: { serverInfo: { name: string } } };
      if (initRes.result?.serverInfo?.name !== 'readbell') {
        throw new Error('MCP initialize did not return readbell serverInfo');
      }

      const listRes = await mcpPost({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      }).then((r) => r.json()) as { result: { tools: Array<{ name: string }> } };
      snapshot.mcp_tools = listRes.result.tools.map((t) => t.name).sort();

      const regMcp = await mcpPost({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'readbell_register',
          arguments: { label: `mcp-${runtime}` },
        },
      }).then((r) => r.json()) as {
        result: { structuredContent: { api_key: string } };
      };
      const apiKey = regMcp.result.structuredContent.api_key;

      const wrapMcp = await mcpPost({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'readbell_wrap_email',
          arguments: {
            api_key: apiKey,
            text: 'MCP live E2E https://example.org/doc',
            subject: 'MCP test',
          },
        },
      }).then((r) => r.json()) as {
        result: { structuredContent: { email_id: string; tracked_html: string } };
      };
      const emailId = wrapMcp.result.structuredContent.email_id;
      if (!wrapMcp.result.structuredContent.tracked_html.includes(`/a/${emailId}.png`)) {
        throw new Error('MCP readbell_wrap_email output missing clean asset URL');
      }

      const statusMcp = await mcpPost(
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'readbell_get_email_status',
            arguments: { email_id: emailId },
          },
        },
        apiKey
      ).then((r) => r.json()) as { result: { structuredContent: { email_id: string } } };
      if (statusMcp.result.structuredContent.email_id !== emailId) {
        throw new Error('MCP readbell_get_email_status mismatched email_id');
      }

      const parseErr = await mcpPost('{bad', undefined).then((r) => r.json()) as {
        error: { code: number };
      };
      snapshot.error_status_codes.mcp_parse_error_code = parseErr.error.code;

      const unknownTool = await mcpPost({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'no_such_tool', arguments: {} },
      }).then((r) => r.json()) as { error: { code: number } };
      snapshot.error_status_codes.mcp_unknown_tool_code = unknownTool.error.code;
    });

    // Optional production SSRF verification (when SSRF_CHECK_URL points to ALLOW_LOCAL_WEBHOOKS=false server)
    if (ssrfCheckUrl) {
      await runJourney('production-ssrf-protection', async () => {
        const reg = (await fetch(`${ssrfCheckUrl}/v1/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"label":"ssrf-probe"}',
        }).then((r) => r.json())) as { api_key: string };

        const probeLocal = await fetch(`${ssrfCheckUrl}/v1/alerts`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${reg.api_key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            channel: 'webhook',
            destination: 'http://127.0.0.1:9999/hook',
          }),
        });
        const probeMeta = await fetch(`${ssrfCheckUrl}/v1/alerts`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${reg.api_key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            channel: 'webhook',
            destination: 'http://169.254.169.254/latest/meta-data',
          }),
        });
        snapshot.ssrf_blocked_in_prod =
          probeLocal.status === 400 && probeMeta.status === 400;
        if (!snapshot.ssrf_blocked_in_prod) {
          throw new Error(
            `SSRF protection did not reject private/metadata webhook URLs (${probeLocal.status}, ${probeMeta.status})`
          );
        }
      });
    }
    }

    report.parity = snapshot;
    report.completed = report.journeys.every((j) => j.passed);
  } finally {
    sink.server.close();
  }

  report.duration_ms = Date.now() - startedAt;
  const outFile = join(artifactsDir, `runtime-${runtime}.json`);
  writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(
    `[runtime-agent] ${runtime}: completed=${report.completed} journeys=${report.journeys.length} findings=${report.findings.length}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
