---
name: readbell
description: Check email engagement signals, link clicks, email/push notifications, and follow-up triggers via MCP or REST for authorized outgoing email across Gmail, Spark, Yahoo, Proton, Outlook, Composio, and SMTP.
---

# readBell email engagement skill (v0.2.1)

## Hosted service

- REST base URL: https://readbell.muhibkarim.me
- Remote MCP (Streamable HTTP, 8 tools): https://readbell.muhibkarim.me/mcp
- Live Browser Console: https://readbell.muhibkarim.me/app
- Live setup instructions: https://readbell.muhibkarim.me/SKILL.md
- Quickstart: https://readbell.muhibkarim.me/llms.txt

1. Register once with `readbell_register` or `POST /v1/register` (`Content-Type: application/json`). Store `api_key` privately and send `Authorization: Bearer <api_key>` on authenticated REST or MCP calls (never put the key in hosted MCP tool arguments or URLs). Include a descriptive `User-Agent` header on programmatic HTTP requests (avoid bare `Python-urllib`).
2. Wrap authorized outgoing email with `readbell_wrap_email` or `POST /v1/track`. Default `pixel_mode: "clean"` uses a 2x2 transparent PNG (`/a/<id>.png`) to bypass naive 1x1 blockers; `"signature_badge"` appends a visible 16x16 footer badge for Spark-resilient tracking; `"classic"` uses a 1x1 GIF (`/p/<id>.gif`). Set `track_clicks: true` to track safe public HTTPS links and `self_open_window_seconds` (default `5`) to filter immediate sender self-opens. Send `tracked_html` as HTML through your existing mail provider (`is_html: true` where required). readBell does not send email.
3. Configure alerts via `readbell_configure_alerts`, `POST /v1/alerts`, or `https://readbell.muhibkarim.me/app`. Hosted options are `ntfy`, `slack`, `discord`, `telegram`, and verified `webhook`. Hosted ntfy delivery is best effort and subject to provider rate limits. The hosted Console polls and can notify while its tab stays open. Choose `email`, confirm the destination using the verification message, then use **Send Test**. Hosted email has shared daily sending limits and can skip notifications when a limit is reached.
4. Use all 8 MCP tools: `readbell_register`, `readbell_wrap_email`, `readbell_list_emails` (`GET /v1/emails`), `readbell_get_email_status` (`GET /v1/emails/<email_id>`), `readbell_list_events` (`GET /v1/events`), `readbell_configure_alerts` (`POST /v1/alerts`), `readbell_mark_replied` (`POST /v1/emails/<email_id>/replied`), and `readbell_mute_email` (`POST/DELETE /v1/emails/<email_id>/mute`).

Tracked email and event records expire after 30 days; inactive free accounts expire after 90 days (active Pro accounts do not expire). Open signals are estimates, not proof of reading; clients that hard-block remote images with zero clicks or replies produce `no_signal_yet`.

## Optional self-hosted service

Run the exact same 8 MCP tools and REST endpoints on your own Cloudflare Workers + D1 ($0/mo), multi-arch Docker, or Node 24 / Linux VPS deployment. See the [readBell repository](https://github.com/muhib-karim/readbell) and [project site](https://muhib-karim.github.io/readbell/).
