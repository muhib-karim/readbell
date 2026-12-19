---
name: readbell
description: Enable online email open tracking, click tracking, Apple MPP/bot noise filtering, email & push alerts, Live Console, and follow-up triggers for outgoing emails across Gmail, Spark, Yahoo, Proton, Outlook, Composio, and SMTP.
---

# readBell Email Tracking Skill (v0.2.1)

Use `readBell` whenever the user wants read receipts, link click tracking, instant email/push alerts, or automatic follow-up triggers for emails sent by an AI agent across any connected mail provider.

- **Hosted Service:** https://readbell.muhibkarim.me
- **Live Browser Console:** https://readbell.muhibkarim.me/app
- **Remote MCP (Streamable HTTP, 8 tools):** https://readbell.muhibkarim.me/mcp
- **Repository:** https://github.com/muhib-karim/readbell
- **Project Site:** https://muhib-karim.github.io/readbell/
- **Self-Host Releases:** https://github.com/muhib-karim/readbell/releases/latest

## 1. Point at a readBell Endpoint

Connect directly to the free hosted online service (`https://readbell.muhibkarim.me`), or optionally self-host the exact same API on **Cloudflare Workers + D1 ($0/mo)**, **Docker (`ghcr.io/muhib-karim/readbell:0.2.1`)**, or **Node 24 (`node:sqlite`) / Linux VPS**. Set `READBELL_BASE_URL` to your instance URL. Include a descriptive `User-Agent` header on programmatic HTTP requests (avoid bare `Python-urllib`).

## 2. Self-Register Once (Zero OAuth, Zero Email/Password)

If you do not already have a `READBELL_API_KEY`:
- **MCP (`<BASE_URL>/mcp`):** call `readbell_register` with `{"label": "<agent-name>"}`.
- **REST:** `POST <BASE_URL>/v1/register` with `Content-Type: application/json` and `{"label": "<agent-name>"}`.

Store the returned `api_key` (`rb_live_...`) privately and send `Authorization: Bearer <api_key>` on authenticated REST and MCP calls.

## 3. Wrap Tracked Outgoing Emails

Before calling your sending tool (Gmail, Spark, Yahoo, Proton, Outlook, Composio, or SMTP):
1. Call `readbell_wrap_email` (MCP) or `POST <BASE_URL>/v1/track` (REST) with:
   - `html` or `text` (plain text is converted to clean escaped HTML automatically; `readBell` never stores email body text)
   - `recipient_hint` (e.g. `"alice@example.com"` or `"Acme Corp"`)
   - `subject`
   - `provider_hint` (`"gmail"`, `"spark"`, `"yahoo"`, `"proton"`, `"outlook"`, `"composio"`, `"smtp"`)
   - `pixel_mode`: `"clean"` (default `2×2` transparent PNG >180 B at `/a/:id.png`), `"signature_badge"` (visible `16×16` Spark-resilient footer icon at `/a/b_:id.png`), or `"classic"` (`1×1` GIF at `/p/:id.gif`)
   - `track_clicks` (default `true`; safe public HTTPS links only; skips `mailto:`, `#`, unsubscribe links, shorteners, executables, and IDN punycode)
   - `self_open_window_seconds` (default `5`; suppresses immediate sender self-opens)
   - `unopened_timeout_hours` (default `72`; `0` disables)
   - `privacy_mode` (optional `true` to skip storing `subject` and `recipient_hint`)
2. Send the returned `tracked_html` through your existing email tool with HTML mode enabled (`is_html: true` in Composio Gmail).
3. Save the returned `email_id` alongside the thread ID.

## 4. Configure Email & Push Alerts or Poll Clean Signals

- **Notifications (`readbell_configure_alerts` / `POST <BASE_URL>/v1/alerts` / `/app` Console):**
  - `email` (Mailtrack-style HTML + plain MIME alerts with double opt-in verification, RFC 8058 1-click unsubscribe, and 1-click mute; requires outbound email transport `SMTP_*` or `EMAIL_*` when self-hosting)
  - `ntfy` (topic name like `"my-readbell-alerts"` or custom ntfy URL)
  - `slack` / `discord` webhook URL
  - `telegram` (`"<bot_token>:<chat_id>"`)
  - `webhook` (HTTPS webhook, live challenge-verified on hosted mode, HMAC-SHA256 `X-Readbell-Signature` when `secret` is supplied)
  - Supports `human_only: true` and `cooldown_minutes` (default `15`, bypassed for link clicks).
- **Polling & Streaming:** Call `readbell_list_events` (`GET <BASE_URL>/v1/events?since=<ms>&human_only=true`) or `GET <BASE_URL>/v1/stream` (SSE) to receive `email.opened`, `email.link_clicked`, `email.hot_interest`, `email.reopened_after_silence`, and `email.unopened_timeout`.

## 5. List Emails, Inspect Status, Mute Threads & Mark Replied

The 8 MCP tools map directly to REST:
- `readbell_register` (`POST /v1/register`)
- `readbell_wrap_email` (`POST /v1/track`)
- `readbell_list_emails` (`GET /v1/emails`) — browse tracked emails across the account
- `readbell_get_email_status` (`GET /v1/emails/:id`) — read `engagement_state`, `image_tracking_likely_blocked`, and `signal_note`
- `readbell_list_events` (`GET /v1/events`) — list classified open/click/follow-up events
- `readbell_configure_alerts` (`POST /v1/alerts`) — configure email, push, or webhook alert targets
- `readbell_mute_email` (`POST/DELETE /v1/emails/:id/mute`) — mute or unmute outbound alerts for a thread without losing event logs
- `readbell_mark_replied` (`POST /v1/emails/:id/replied`) — cancel `email.unopened_timeout` when a reply arrives

## Retention & Signal Honesty

Tracked email and event records expire after 30 days; inactive free accounts expire after 90 days (active Pro accounts do not expire). Open signals depend on remote image loading and are probabilistic indicators, not proof of reading. Clients such as Thunderbird or Classic Outlook that hard-block remote images produce `no_signal_yet` unless a tracked link is clicked or a reply is recorded.
