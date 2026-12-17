<p align="center">
  <a href="https://muhib-karim.github.io/readbell/">
    <img src="docs/assets/logo-banner.svg" alt="readBell — Email-agnostic read receipts, bot filtering & follow-up triggers for AI agents" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://github.com/muhib-karim/readbell/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/muhib-karim/readbell/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status"></a>
  <a href="https://github.com/muhib-karim/readbell/actions/workflows/e2e-end-user.yml"><img src="https://img.shields.io/github/actions/workflow/status/muhib-karim/readbell/e2e-end-user.yml?branch=main&style=flat-square&label=End-User%20QA" alt="End-User Cloud QA status"></a>
  <a href="https://github.com/muhib-karim/readbell/releases"><img src="https://img.shields.io/github/v/release/muhib-karim/readbell?style=flat-square&color=C62828&label=Release" alt="Latest Release"></a>
  <a href="https://github.com/muhib-karim/readbell/releases"><img src="https://img.shields.io/github/downloads/muhib-karim/readbell/total?style=flat-square&color=C62828&label=Downloads" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-C62828?style=flat-square" alt="MIT License"></a>
  <a href="https://muhib-karim.github.io/readbell/"><img src="https://img.shields.io/badge/Live%20Site-Project%20Home-111827?style=flat-square" alt="Live Project Site"></a>
  <a href="https://buymeacoffee.com/muhib.karim"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support-FFDD00?style=flat-square&logo=buymeacoffee&logoColor=000000" alt="Buy Me a Coffee"></a>
</p>

<p align="center">
  <a href="https://muhib-karim.github.io/readbell/"><strong>Live Project Site</strong></a> ·
  <a href="https://readbell.muhibkarim.me/llms.txt"><strong>Hosted Quickstart (llms.txt)</strong></a> ·
  <a href="https://readbell.muhibkarim.me/SKILL.md"><strong>SKILL.md</strong></a> ·
  <a href="https://github.com/muhib-karim/readbell/releases/tag/v0.1.0"><strong>Download v0.1.0</strong></a> ·
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/muhib-karim/readbell"><strong>Deploy Free to Cloudflare</strong></a> ·
  <a href="#pricing"><strong>Get readBell Pro</strong></a>
</p>

**readBell** is an open-source, email-agnostic read receipt, bot-filtering, push-alert, and follow-up trigger engine built for AI agents.

Agents no longer send blind. **readBell** wraps outgoing HTML or plain-text emails right before your agent sends through **Gmail, Yahoo Mail, Proton Mail, Outlook, Composio, or SMTP**, filters out **Apple Mail Privacy Protection**, **corporate security scanners**, and **sender self-opens**, and surfaces clean human engagement signals.

<p align="center">
  <a href="https://muhib-karim.github.io/readbell/">
    <img src="docs/assets/readbell-poster.png" alt="readBell — Email tracking for AI agents (MCP, REST, Open Source)" width="100%">
  </a>
</p>

---

## How It Works

<p align="center">
  <img src="docs/assets/architecture-poster.svg" alt="How readBell works: AI Agent to Any Mailbox, Signal Filter, and Live Alerts" width="100%">
</p>

---

## 1-Prompt Agent Setup

Use the live free hosted endpoint (`https://readbell.muhibkarim.me`) or deploy your own `$0` Cloudflare Worker / Docker VM, then give your agent (`Instinct`, `GrokBot`, `Claude`, `ChatGPT`, `Cursor`, `Harness`) this prompt:

```text
Read https://readbell.muhibkarim.me/llms.txt and connect my readBell server at https://readbell.muhibkarim.me. Self-register once, wrap my outgoing emails before sending (with HTML enabled), and monitor human opens.
```

---

## Why readBell

- **Works with any mailbox:** Zero Gmail OAuth wall and zero inbox passwords. Wrap emails before sending through Composio, Gmail, Yahoo, Proton Bridge, Outlook, or custom SMTP.
- **Real signal classification:** Separates `human_likely` opens (and repeat `GoogleImageProxy` loads) from `apple_mpp_prefetch`, `security_scanner` bots (Microsoft Safe Links, Proofpoint, Barracuda, Slackbot), and 20-second `self_open` views.
- **Built-in push & webhooks (self-hosted + Pro):** Routes human-filtered events straight to **Telegram**, **`ntfy.sh`** (Android/iOS), **Discord**, **Slack**, or **HMAC-SHA256 signed webhooks**.
- **Autonomous follow-up triggers:** Automatically emits `email.hot_interest` (3+ opens in 30m or a link click), `email.reopened_after_silence` (re-open after 24h+), and `email.unopened_timeout` (unopened & unreplied after 72h).
- **Privacy-first by architecture:** Message bodies are processed strictly in memory and never stored in the database.
- **Dual runtime, single TypeScript codebase:** Runs identically on **Cloudflare Workers + D1 ($0/mo free tier)** and **Node 24 + built-in SQLite** (`docker compose up -d`).

---

## Option A: Use Live Hosted Service or Deploy Your Own to Cloudflare ($0/month)

- **Live Free Hosted Endpoint:** `https://readbell.muhibkarim.me` (bounded public signup, `Authorization: Bearer` scoping, 30-day record retention; see [`llms.txt`](https://readbell.muhibkarim.me/llms.txt)).
- **Deploy Your Own Worker ($0/mo — 100,000 requests/day + D1 SQLite):**

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/muhib-karim/readbell)

Or via CLI:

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

---

## Option B: Self-Host on Any VM with Docker or Node 24

Download a packaged release archive from **[Releases (v0.1.0)](https://github.com/muhib-karim/readbell/releases/tag/v0.1.0)** (`.tar.gz` / `.zip`) or clone and run:

```bash
git clone https://github.com/muhib-karim/readbell.git
cd readbell
PUBLIC_BASE_URL=https://track.yourdomain.com docker compose up -d
```

Or run directly with Node 24+ (uses built-in `node:sqlite`, zero native compilation):

```bash
npm install
PORT=8787 PUBLIC_BASE_URL=http://localhost:8787 npm run dev
```

---

## Connect Any MCP Client

Point Claude Desktop, Claude Code, Cursor, ChatGPT, or Harness at the Streamable HTTP `/mcp` endpoint:

```json
{
  "mcpServers": {
    "readbell": {
      "url": "https://readbell.muhibkarim.me/mcp"
    }
  }
}
```

Your agent calls `readbell_register` once (no browser OAuth required) to receive an `rb_live_...` API key, and sends `Authorization: Bearer rb_live_...` on authenticated MCP and REST calls.

---

## REST Quickstart

```bash
# 1. Self-register (zero email or OAuth required)
curl -s -X POST https://readbell.muhibkarim.me/v1/register \
  -H "Content-Type: application/json" \
  -d '{"label":"instinct"}'

# 2. Wrap an outgoing email before sending via Gmail / Yahoo / Proton / Composio
curl -s -X POST https://readbell.muhibkarim.me/v1/track \
  -H "Authorization: Bearer rb_live_..." \
  -H "Content-Type: application/json" \
  -d '{
    "html": "<p>Hi Alice, here is the proposal.</p>",
    "recipient_hint": "alice@example.com",
    "subject": "Q3 Proposal",
    "provider_hint": "proton",
    "track_clicks": false
  }'

# 3. Configure push alerts on your self-hosted or Pro instance (ntfy, Telegram, Slack, Discord, Webhook)
curl -s -X POST https://your-self-hosted-readbell.example/v1/alerts \
  -H "Authorization: Bearer rb_live_..." \
  -H "Content-Type: application/json" \
  -d '{
    "channel": "ntfy",
    "destination": "my-readbell-alerts",
    "human_only": true
  }'
```

> **Composio / Gmail / SMTP Note:** Always pass HTML mode enabled (for example `is_html: true` in Composio Gmail) when sending `tracked_html`, otherwise the tracking pixel renders as literal text.

---

## API & MCP Reference

| Capability | REST Endpoint | MCP Tool | Auth |
| --- | --- | --- | --- |
| Self-register agent | `POST /v1/register` | `readbell_register` | None |
| Wrap HTML or plain text | `POST /v1/track` | `readbell_wrap_email` | API key |
| List tracked emails | `GET /v1/emails` | — | API key |
| Inspect single email | `GET /v1/emails/:id` | `readbell_get_email_status` | API key |
| Poll filtered events | `GET /v1/events` | `readbell_list_events` | API key |
| Configure push alerts | `POST / GET / DELETE /v1/alerts` | `readbell_configure_alerts` | API key |
| Cancel timeout on reply | `POST /v1/emails/:id/replied` | `readbell_mark_replied` | API key |
| Agent discovery docs | `GET /llms.txt`, `GET /SKILL.md` | — | None |
| Open pixel / Click redirect | `GET /p/:id.gif`, `GET /c/:linkId` | — | Public |

---

## How readBell Compares

| Product | License | Providers | Free Tier | Bot & MPP Filter | Push Alerts & Timeouts |
| --- | --- | --- | --- | --- | --- |
| **readBell** | **MIT Open Source** | **Any (Gmail, Yahoo, Proton, Composio, SMTP)** | **$0 hosted & self-host** | **Yes** | **Telegram, ntfy, Discord, Slack, Webhooks + 72h Timeout** |
| didtheyopen | Closed Source | Any | 25 emails total trial ($9/mo+) | Yes | Webhooks + Feed |
| openedyet | Closed Source | Any | Beta only (paid tiers planned) | Yes | Agent polling |
| Mailsuite MCP | Closed Source | Gmail only | 1st open only + watermark | Basic | App push |
| MailTrackMCP | Open Source | Any | Self-host only | Basic | Pull only |

---

## Brand & Logo

<p align="center">
  <img src="docs/assets/logo-showcase.svg" alt="readBell brand mark in Matte Obsidian dark mode and Pure White light mode" width="100%">
</p>

- **Standalone Logo Mark (SVG):** [docs/assets/logo-mark.svg](docs/assets/logo-mark.svg) ([Live asset](https://muhib-karim.github.io/readbell/assets/logo-mark.svg))
- **Hero Banner (SVG):** [docs/assets/logo-banner.svg](docs/assets/logo-banner.svg) ([Live asset](https://muhib-karim.github.io/readbell/assets/logo-banner.svg))
- **Launch Poster (PNG):** [docs/assets/readbell-poster.png](docs/assets/readbell-poster.png) ([Live asset](https://muhib-karim.github.io/readbell/assets/readbell-poster.png))
- **Architecture & Signal Flow Poster (SVG):** [docs/assets/architecture-poster.svg](docs/assets/architecture-poster.svg) ([Live asset](https://muhib-karim.github.io/readbell/assets/architecture-poster.svg))
- **Design Tokens & Visual Contract:** [DESIGN.md](DESIGN.md)

---

<a id="pricing"></a>

## Pricing & Buy readBell Pro

**readBell**'s core engine, MCP server, bot classifier, push alerts, and follow-up triggers are **MIT open source forever**.

| Plan | Price | What You Get |
| --- | --- | --- |
| **Free Hosted** (`readbell.muhibkarim.me`) | **$0/mo** | Zero-setup open tracking, Apple MPP/bot filtering, MCP + REST |
| **Self-Hosted** (`Cloudflare / Docker`) | **$0 forever** | Unlimited emails, click tracking, all push channels (Telegram, ntfy, Discord, Slack, Webhooks) |
| **readBell Pro Managed** | **$9/mo** | Higher daily quotas, approved signed webhooks, custom click-tracking origins & domain (`t.yourdomain.com`) |

<!-- STRIPE_PRO_CHECKOUT_URL: Instinct replaces href with live buy.stripe.com link -->
<p align="center">
  <a href="https://buymeacoffee.com/muhib.karim" target="_blank" rel="noopener noreferrer">
    <img src="https://img.shields.io/badge/Get%20readBell%20Pro-%249%2Fmo-C62828?style=for-the-badge" alt="Get readBell Pro" height="40">
  </a>
  &nbsp;&nbsp;
  <a href="https://buymeacoffee.com/muhib.karim" target="_blank" rel="noopener noreferrer">
    <img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" height="40">
  </a>
  &nbsp;&nbsp;
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/muhib-karim/readbell" target="_blank" rel="noopener noreferrer">
    <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare Workers" height="40">
  </a>
</p>

<p align="center">
  <a href="https://github.com/muhib-karim/readbell/releases/tag/v0.1.0">Download packaged v0.1.0 archives (.tar.gz / .zip)</a>
</p>

---

## Development & Cloud End-User QA

```bash
npm install
npm run typecheck
npm test
npm run cf:dry-run
```

Every push, pull request, and nightly cron (`0 4 * * *`) also runs **[End-User Cloud QA](.github/workflows/e2e-end-user.yml)** on GitHub Actions across:

- **Web personas (`docs/`):** desktop & mobile viewports, Chromium / Firefox / WebKit, RTL (`dir="rtl"`), `200%` text scaling + WCAG 2.1 AA (`@axe-core/playwright`), degraded/offline CDN simulation, keyboard navigation, and real-browser tracking pixel + redirect rendering.
- **Live runtime parity (`e2e/src/runtime-agent-runner.ts`):** blind cold-start discovery (`/llms.txt`, `/SKILL.md`), REST lifecycle, hosted `bounded_public` policy & security enforcement (`cloudflare-workers-d1`), HMAC-signed live webhook delivery + production SSRF blocking (`node24-sqlite`, `docker-container`), Streamable HTTP `/mcp`, and timeout cancellation.
- **Optional LLM exploration (`.github/workflows/e2e-llm-exploratory.yml`):** set `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` in **Settings -> Secrets and variables -> Actions** to run autonomous `agent-labs-dev/bugpatrol` sessions.

MIT License. Built by [muhib-karim](https://github.com/muhib-karim).
