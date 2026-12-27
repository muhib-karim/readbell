<p align="center">
  <a href="https://readbell.muhibkarim.me/">
    <img src="docs/assets/logo-banner.svg" alt="readBell v0.2.1 — Online email tracking, bot filtering, instant alerts, and Live Console for AI agents" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://github.com/muhib-karim/readbell/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/muhib-karim/readbell/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status"></a>
  <a href="https://github.com/muhib-karim/readbell/actions/workflows/e2e-end-user.yml"><img src="https://img.shields.io/github/actions/workflow/status/muhib-karim/readbell/e2e-end-user.yml?branch=main&style=flat-square&label=End-User%20QA" alt="End-User Cloud QA status"></a>
  <a href="https://github.com/muhib-karim/readbell/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/muhib-karim/readbell/release.yml?style=flat-square&label=Server%20Release" alt="Server & Deployment Release"></a>
  <a href="https://github.com/muhib-karim/readbell/releases/tag/v0.2.1"><img src="https://img.shields.io/github/v/release/muhib-karim/readbell?style=flat-square&color=C62828&label=Release" alt="Latest Release v0.2.1"></a>
  <a href="https://github.com/muhib-karim/readbell/releases"><img src="https://img.shields.io/github/downloads/muhib-karim/readbell/total?label=GitHub%20release%20downloads&amp;style=flat-square&amp;color=C62828" alt="readbell GitHub release downloads across all releases"></a>
  <a href="https://github.com/muhib-karim/readbell/pkgs/container/readbell"><img src="https://img.shields.io/badge/GHCR-amd64%20%7C%20arm64-C62828?style=flat-square&logo=docker&logoColor=white" alt="GHCR Docker Multi-Arch"></a>
  <a href="https://glama.ai/mcp/connectors/me.muhibkarim.readbell/read-bell"><img src="https://img.shields.io/badge/Glama%20MCP-Verified-C62828?style=flat-square" alt="Glama MCP Verified"></a>
  <a href="https://glama.ai/mcp/servers/muhib-karim/readbell"><img src="https://glama.ai/mcp/servers/muhib-karim/readbell/badges/score.svg" alt="readBell on Glama MCP Servers"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-111827?style=flat-square" alt="MIT License"></a>
  <a href="https://buymeacoffee.com/muhib.karim"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support-FFDD00?style=flat-square&logo=buymeacoffee&logoColor=000000" alt="Buy Me a Coffee"></a>
</p>

<p align="center">
  <strong><a href="https://readbell.muhibkarim.me/">Live Service</a></strong> ·
  <strong><a href="https://readbell.muhibkarim.me/app">Live Console <code>/app</code></a></strong> ·
  <strong><a href="https://readbell.muhibkarim.me/llms.txt">Connect Agent (<code>llms.txt</code>)</a></strong> ·
  <strong><a href="https://readbell.muhibkarim.me/SKILL.md">Agent Skill (<code>SKILL.md</code>)</a></strong> ·
  <strong><a href="#self-host">Self-Host ($0)</a></strong> ·
  <strong><a href="#pricing">Pricing</a></strong>
</p>

<p align="center">
  <a href="https://muhib-karim.github.io/readbell/">
    <img src="docs/assets/readbell-poster.png" alt="readBell v0.2.1 launch poster showing online email tracking for AI agents, anti-heuristic 2x2 PNG, live signal filtering, and email/push alerts" width="100%">
  </a>
</p>

> **readBell** is an open-source (MIT) **online email-tracking & follow-up service for AI agents** — Streamable HTTP `/mcp` (8 tools), REST API, Live `/app` Console, and public pixel/click endpoints. Keep sending through Gmail, Spark, Yahoo, Proton, Outlook, Composio, or SMTP with zero inbox OAuth and zero email body storage. Use the free hosted service immediately or optionally self-host on **Cloudflare Workers ($0/mo)**, **multi-arch Docker**, or **Node 24 / Linux VPS**.

---

## Quick Start: Free Hosted Service (`https://readbell.muhibkarim.me`)

No downloads or setup required. Connect straight to the live hosted endpoint:

- **1-Prompt Agent Setup** — paste into Claude, ChatGPT, Cursor, Codex, or OpenCode:

```text
Read https://readbell.muhibkarim.me/llms.txt and connect to readBell. Self-register once, wrap authorized outgoing emails as HTML (is_html: true), and monitor likely human opens.
```

- **MCP JSON** (Streamable HTTP, zero OAuth — verified on [Glama MCP](https://glama.ai/mcp/connectors/me.muhibkarim.readbell/read-bell)):

```json
{
  "mcpServers": {
    "readbell": {
      "url": "https://readbell.muhibkarim.me/mcp"
    }
  }
}
```

- **Live Browser Console:** Open **[`https://readbell.muhibkarim.me/app`](https://readbell.muhibkarim.me/app)** to paste your API key, wrap emails, enable open-tab browser notifications, inspect opens/clicks, mute or mark replies, and manage alert channels.

Your agent calls `readbell_register` once to obtain an `rb_live_...` API key, then sends `Authorization: Bearer rb_live_...` on authenticated MCP and REST calls.

---

## How It Works

<p align="center">
  <img src="docs/assets/architecture-poster.svg" alt="How readBell v0.2.1 works: AI Agent with 8 MCP tools and REST to Any Mailbox, Signal Filter, and Live Alerts & Console" width="100%">
</p>

---

## Live Console & Anti-Heuristic Tracking

<p align="center">
  <img src="docs/assets/console-showcase.svg" alt="readBell Live Browser Console (/app) and anti-heuristic tracking modes (clean, signature_badge, classic)" width="100%">
</p>

<p align="center">
  <a href="https://muhib-karim.github.io/readbell/#signals">
    <img src="readbell-signal-demo.png" alt="readBell's interactive signal simulator classifies an Apple Mail Privacy Protection prefetch and suppresses its alert" width="100%">
  </a>
</p>

<p align="center"><em>Interactive signal simulator with example data: readBell suppresses an Apple Mail Privacy Protection prefetch. An open signal is probabilistic and never proof of reading.</em></p>

---

## Why readBell

- **Online-first, works with any mailbox:** Zero Gmail OAuth wall and zero inbox passwords. Wrap emails before sending through Composio, Gmail, Spark, Yahoo, Proton Bridge, Outlook, or custom SMTP.
- **Anti-heuristic tracking modes:** Defaults to `clean` (2×2 transparent PNG, >180 B, no `width="1"` or `opacity:0`, top-of-body placement on >75 KB emails to beat Gmail clipping), plus `signature_badge` (visible 16×16 Spark-resilient footer icon) and `classic` (1×1 GIF).
- **Real signal classification:** Separates `human_likely` opens (`GoogleImageProxy`, `YahooMailProxy`, `FastmailUA`, direct browsers) and user-gesture `Sec-Fetch-User` clicks from `apple_mpp_prefetch`, `privacy_proxy_prefetch` (Proton), `security_scanner` (Safe Links / Proofpoint / Mimecast / `HEAD` / multi-link bursts), and configurable `self_open` views (`self_open_window_seconds`, default `5`).
- **Email alerts, live console & push notifications:** Double opt-in `email` alerts (1-click mute, RFC 8058 unsubscribe, repeat-open cooldown), open-tab browser notifications in [`/app`](https://readbell.muhibkarim.me/app), `ntfy`, `slack`, `discord`, `telegram`, and live-verified `webhook` targets.
- **Honest signal boundaries:** Message bodies are processed in memory and never stored. Clients like Thunderbird or Classic Outlook that hard-block all remote images produce `no_signal_yet` unless a tracked link is clicked or a reply arrives (`image_tracking_likely_blocked: true`); `human_likely` is an indicator, not proof of reading.
- **Full self-host parity:** The exact same codebase powers the free hosted service, **Cloudflare Workers + D1 ($0/mo)**, **multi-arch Docker**, and **Node 24 (`node:sqlite`) / Linux VPS** deployments.

---

## REST Quickstart

```bash
# 1. Self-register (zero email or OAuth required; send a descriptive User-Agent header)
curl -s -X POST https://readbell.muhibkarim.me/v1/register \
  -H "User-Agent: my-agent/1.0" \
  -H "Content-Type: application/json" \
  -d '{"label":"my-agent"}'

# 2. Wrap an outgoing email before sending via Gmail / Spark / Yahoo / Proton / Composio
curl -s -X POST https://readbell.muhibkarim.me/v1/track \
  -H "Authorization: Bearer rb_live_..." \
  -H "Content-Type: application/json" \
  -d '{
    "html": "<p>Hi Alice, review <a href=\"https://example.com/q3\">the proposal</a>.</p>",
    "recipient_hint": "alice@example.com",
    "subject": "Q3 Proposal",
    "provider_hint": "gmail",
    "pixel_mode": "clean",
    "track_clicks": true,
    "self_open_window_seconds": 5
  }'

# 3. Configure Mailtrack-style email or push alerts
curl -s -X POST https://readbell.muhibkarim.me/v1/alerts \
  -H "Authorization: Bearer rb_live_..." \
  -H "Content-Type: application/json" \
  -d '{
    "channel": "ntfy",
    "destination": "my-readbell-alerts",
    "human_only": true,
    "cooldown_minutes": 15
  }'
```

> **Composio / Gmail / SMTP Note:** Always send `tracked_html` with HTML mode enabled (`is_html: true` in Composio Gmail). When calling `https://readbell.muhibkarim.me` from Python or Go scripts, pass a descriptive `User-Agent` header (e.g., `my-agent/1.0`; bare `Python-urllib` may be rejected by Cloudflare Browser Integrity Check).

---

## Email Client Compatibility & Honest Limits

| Mail Client | Default Behavior | readBell Strategy |
| --- | --- | --- |
| **Gmail (Web / Mobile)** | Loads via `GoogleImageProxy` for trusted senders; clips emails >102 KB | `clean` 2×2 PNG + top-of-body placement >75 KB + click tracking |
| **Spark Mail** | Remote images ON, strips 1×1 pixels by default | `clean` 2×2 PNG (>180 B) or `signature_badge` (visible 16×16) + click tracking |
| **Apple Mail (MPP)** | Prefetches images on arrival via iCloud relay (`Mozilla/5.0`) | Filtered as `apple_mpp_prefetch`; Safari Private Relay clicks stay `human_likely` |
| **Outlook / M365** | Classic blocks images by default; Defender Safe Links scans URLs | `HEAD`/timing/burst/header click-scanner filter + reply detection |
| **Proton / Thunderbird** | Strips trackers or blocks all remote images by default | No remote pixel can fire; use Click Tracking + Reply marking + `image_tracking_likely_blocked` |

---

## API & 8-Tool MCP Reference

| Capability | REST Endpoint | MCP Tool | Auth |
| --- | --- | --- | --- |
| Live browser console | `GET /app` | — | Key in UI |
| Account plan & limits | `GET /v1/account` | — | API key |
| Self-register agent | `POST /v1/register` | `readbell_register` | None |
| Wrap HTML or plain text | `POST /v1/track` | `readbell_wrap_email` | API key |
| List tracked emails | `GET /v1/emails` | `readbell_list_emails` | API key |
| Inspect single email | `GET /v1/emails/:id` | `readbell_get_email_status` | API key |
| Mute / unmute thread alerts | `POST/DELETE /v1/emails/:id/mute` | `readbell_mute_email` | API key |
| Poll or stream events | `GET /v1/events`, `GET /v1/stream` | `readbell_list_events` | API key |
| Configure & test alerts | `POST/GET/DELETE /v1/alerts`, `/test` | `readbell_configure_alerts` | API key |
| Cancel timeout on reply | `POST /v1/emails/:id/replied` | `readbell_mark_replied` | API key |
| Agent discovery docs | `GET /llms.txt`, `GET /SKILL.md` | — | None |
| Open assets / Click redirect | `GET /a/:id.png`, `/a/b_:id.png`, `/p/:id.gif`, `/c/:linkId` | — | Public |

`POST /v1/track` and `readbell_wrap_email` accept `pixel_mode` (`"clean"`, `"signature_badge"`, `"classic"`), `track_clicks` (default `true`), `self_open_window_seconds` (default `5`), `unopened_timeout_hours` (default `72`, `0` disables), and `privacy_mode: true` (omits storing `subject` and `recipient_hint`).

---

<a id="self-host"></a>

## Self-Host Your Own Server ($0 Forever)

<p align="center">
  <img src="docs/assets/platforms-banner.svg" alt="readBell v0.2.1 online and self-host options: Free Hosted, Cloudflare Workers, Docker GHCR, and Node 24 / Linux VPS" width="100%">
</p>

> **Outbound Email Alert Note:** Hosted Free and Pro support email alerts. In `/app`, add an email channel, confirm your address, and use **Send Test**. Hosted email has shared daily sending limits; notifications can be skipped when a limit is reached. Self-hosted email alerts require `SMTP_*` or `EMAIL_*` configuration. Other hosted options are `ntfy`, Slack, Discord, Telegram, verified webhooks, and `/app` browser notifications while the Console tab stays open. Hosted `ntfy` delivery is best effort and subject to provider rate limits. See [`.env.example`](.env.example).

### 1. Cloudflare Workers + D1 ($0/mo)

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/muhib-karim/readbell)

Or deploy via CLI (or unpack [readbell-v0.2.1-cloudflare-worker.zip](https://github.com/muhib-karim/readbell/releases/download/v0.2.1/readbell-v0.2.1-cloudflare-worker.zip)):

```bash
git clone https://github.com/muhib-karim/readbell.git
cd readbell
npm install
npx wrangler login
npx wrangler d1 create readbell-db
# Update database_id in wrangler.toml with the ID printed above
npm run cf:migrate:remote
npm run cf:deploy
```

### 2. Docker Multi-Arch (`ghcr.io/muhib-karim/readbell:0.2.1`) & Compose

```bash
docker run -d --name readbell \
  -p 8787:8787 \
  -v readbell_data:/data \
  -e PUBLIC_BASE_URL=https://track.yourdomain.com \
  ghcr.io/muhib-karim/readbell:0.2.1
```

Or build from source with Docker Compose:

```bash
git clone https://github.com/muhib-karim/readbell.git
cd readbell
PUBLIC_BASE_URL=https://track.yourdomain.com docker compose up -d
```

### 3. Node 24 Bundle / Optional Linux Server Binary

```bash
# Single-file Node 24 bundle (built-in node:sqlite, zero npm install)
tar -xzf readbell-v0.2.1-node-bundle.tar.gz
PORT=8787 PUBLIC_BASE_URL=https://track.yourdomain.com node readbell.cjs

# Optional standalone Linux server binary (no Node.js required)
tar -xzf readbell-v0.2.1-linux-x64.tar.gz
PORT=8787 PUBLIC_BASE_URL=https://track.yourdomain.com ./readbell
```

### Server Release Artifacts (`v0.2.1`)

| Target | Architecture | Format | Direct Download (`v0.2.1`) |
| --- | --- | --- | --- |
| **Cloudflare Workers** | Global Edge + D1 | 1-Click / `.zip` | [readbell-v0.2.1-cloudflare-worker.zip](https://github.com/muhib-karim/readbell/releases/download/v0.2.1/readbell-v0.2.1-cloudflare-worker.zip) |
| **Docker (GHCR)** | `linux/amd64` & `linux/arm64` | Container image | `docker pull ghcr.io/muhib-karim/readbell:0.2.1` |
| **Node 24 Bundle** | Cross-platform server | Single-file `.cjs` | [readbell-v0.2.1-node-bundle.tar.gz](https://github.com/muhib-karim/readbell/releases/download/v0.2.1/readbell-v0.2.1-node-bundle.tar.gz) |
| **Linux Server Binary** | `x64` (`amd64`) | `.tar.gz` binary | [readbell-v0.2.1-linux-x64.tar.gz](https://github.com/muhib-karim/readbell/releases/download/v0.2.1/readbell-v0.2.1-linux-x64.tar.gz) |
| **Linux Server Binary** | `arm64` (`aarch64`) | `.tar.gz` binary | [readbell-v0.2.1-linux-arm64.tar.gz](https://github.com/muhib-karim/readbell/releases/download/v0.2.1/readbell-v0.2.1-linux-arm64.tar.gz) |
| **Source + Prebuilt `dist/`** | Cross-platform | `.tar.gz` / `.zip` | [`.tar.gz`](https://github.com/muhib-karim/readbell/releases/download/v0.2.1/readbell-v0.2.1.tar.gz) · [`.zip`](https://github.com/muhib-karim/readbell/releases/download/v0.2.1/readbell-v0.2.1.zip) |
| **Checksums** | SHA-256 | Text manifest | [SHA256SUMS.txt](https://github.com/muhib-karim/readbell/releases/download/v0.2.1/SHA256SUMS.txt) |

Verify any archive against [SHA256SUMS.txt](https://github.com/muhib-karim/readbell/releases/download/v0.2.1/SHA256SUMS.txt):

```bash
curl -fsSLO https://github.com/muhib-karim/readbell/releases/download/v0.2.1/SHA256SUMS.txt
sha256sum -c SHA256SUMS.txt --ignore-missing
```

---

## How readBell Compares

| Product | License | Providers | Free Tier | Bot & MPP Filter | Alerts & Console |
| --- | --- | --- | --- | --- | --- |
| **readBell** | **MIT Open Source** | **Any (Gmail, Spark, Yahoo, Proton, Composio, SMTP)** | **$0 hosted & self-host** | **Yes** | **Email, `/app` Console, ntfy, Slack, Discord, TG, Webhook** |
| didtheyopen | Closed Source | Any | 25 emails total trial ($9/mo+) | Yes | Webhooks + Feed |
| openedyet | Closed Source | Any | Beta only (paid tiers planned) | Yes | Agent polling |
| Mailsuite MCP | Closed Source | Gmail only | 1st open only + watermark | Basic | App push |
| MailTrackMCP | Open Source | Any | Self-host only | Basic | Pull only |

---

<a id="pricing"></a>

## Plans & Pricing

**readBell**'s core engine, MCP server, bot classifier, email & push alerts, Live `/app` Console, and follow-up triggers are **MIT open source forever**.

| Plan | Price | Quotas & Capabilities |
| --- | --- | --- |
| **Free Hosted** (`readbell.muhibkarim.me`) | **$0/mo** | 50 tracked emails/day, 200 events/day, 5 alert targets, 5 tracked links/email, Live `/app` Console |
| **Self-Hosted** (`Cloudflare / Docker / Node 24`) | **$0 forever** | Unlimited emails, events, alert targets, and links; SMTP/HTTP email alerts (with `SMTP_*` / `EMAIL_*`), push channels, and Live `/app` Console |
| **readBell Pro Hosted** | **US$5/month** | 2,500 tracked emails/day, 25,000 events/day, 25 alert targets, 25 tracked links/email, Live `/app` Console |

Hosted retention: tracked email and event records expire after 30 days; inactive free accounts expire after 90 days (active Pro accounts do not expire).

[Get readBell Pro](https://buy.stripe.com/3cI4gAcPQeXR9rkazjfAc00) · [Manage Billing](https://billing.stripe.com/p/login/3cI4gAcPQeXR9rkazjfAc00) · [Privacy and terms](https://muhib-karim.github.io/readbell/privacy.html) · [Support](mailto:contact@muhibkarim.me)

The base price is in US dollars. Stripe may offer your local currency at checkout. After payment, keep the activation tab open and save your new readBell Pro API key privately.

<p align="center">
  <a href="https://buymeacoffee.com/muhib.karim" target="_blank" rel="noopener noreferrer">
    <img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" height="40">
  </a>
  &nbsp;&nbsp;
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/muhib-karim/readbell" target="_blank" rel="noopener noreferrer">
    <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare Workers" height="40">
  </a>
</p>

---

## Brand & Design System

<p align="center">
  <img src="docs/assets/logo-showcase.svg" alt="readBell brand mark in Pure White primary and Brand Red #C62828 inverted themes" width="100%">
</p>

- **Hero Banner (SVG):** [docs/assets/logo-banner.svg](docs/assets/logo-banner.svg) ([Live asset](https://muhib-karim.github.io/readbell/assets/logo-banner.svg))
- **Launch Poster (PNG):** [docs/assets/readbell-poster.png](docs/assets/readbell-poster.png) ([Live asset](https://muhib-karim.github.io/readbell/assets/readbell-poster.png))
- **Online & Self-Host Banner (SVG):** [docs/assets/platforms-banner.svg](docs/assets/platforms-banner.svg) ([Live asset](https://muhib-karim.github.io/readbell/assets/platforms-banner.svg))
- **Architecture & Signal Flow Poster (SVG):** [docs/assets/architecture-poster.svg](docs/assets/architecture-poster.svg) ([Live asset](https://muhib-karim.github.io/readbell/assets/architecture-poster.svg))
- **Live Console & Tracking Modes Showcase (SVG):** [docs/assets/console-showcase.svg](docs/assets/console-showcase.svg) ([Live asset](https://muhib-karim.github.io/readbell/assets/console-showcase.svg))
- **Standalone Logo Mark (SVG):** [docs/assets/logo-mark.svg](docs/assets/logo-mark.svg) ([Live asset](https://muhib-karim.github.io/readbell/assets/logo-mark.svg))
- **Open Graph Card (SVG):** [docs/assets/og-card.svg](docs/assets/og-card.svg) ([Live asset](https://muhib-karim.github.io/readbell/assets/og-card.svg))
- **Design Tokens & Visual Contract:** [DESIGN.md](DESIGN.md)

---

## Development & Cloud End-User QA

```bash
npm install
npm run typecheck
npm test
npm run build
npm run bundle:node
npm run cf:dry-run
```

Every push, pull request, and nightly cron (`0 4 * * *`) runs **[End-User Cloud QA](.github/workflows/e2e-end-user.yml)** on GitHub Actions across:

- **Web personas (`docs/`):** desktop & mobile viewports, Chromium / Firefox / WebKit, RTL (`dir="rtl"`), `200%` text scaling + WCAG 2.1 AA (`@axe-core/playwright`), degraded/offline CDN simulation, keyboard navigation, and real-browser tracking pixel + redirect rendering.
- **Live runtime parity (`e2e/src/runtime-agent-runner.ts`):** blind cold-start discovery (`/llms.txt`, `/SKILL.md`), REST lifecycle, hosted `bounded_public` policy & security enforcement (`cloudflare-workers-d1`), HMAC-signed live webhook delivery + production SSRF blocking (`node24-sqlite`, `docker-container`), Streamable HTTP `/mcp`, and timeout cancellation.
- **Mailpit SMTP deliverability (`QA_MODE=deliverability`):** double opt-in email verification, HTML check scoring across all 3 pixel modes, scanner/MPP suppression, RFC 8058 unsubscribe, and 1-click mute.
- **Multi-SDK, MCP Inspector & Live Console QA (`QA_MODE=sdk-console`):** Python `urllib`, `curl`, Go `net/http`, `@modelcontextprotocol/inspector@2.19.0` CLI (`tools/list` 8 tools), and Playwright `/app` Console with zero CSP, HTTP, or console errors.
- **Server & deployment releases ([`.github/workflows/release.yml`](.github/workflows/release.yml)):** builds and smoke-tests Linux server binaries (`linux-x64`, `linux-arm64`), pushes multi-arch GHCR Docker images (`linux/amd64`, `linux/arm64`), packs Cloudflare Worker + Node 24 bundles + source archives, and publishes `SHA256SUMS.txt`.
- **Optional LLM exploration (`.github/workflows/e2e-llm-exploratory.yml`):** set `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` in **Settings -> Secrets and variables -> Actions** to run autonomous `agent-labs-dev/bugpatrol` sessions.

MIT License. Built by [muhib-karim](https://github.com/muhib-karim).
