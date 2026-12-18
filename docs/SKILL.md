---
name: readbell
description: Check email engagement signals, link clicks, email/push notifications, and follow-up triggers via MCP or REST for authorized outgoing email.
---

# readBell email engagement skill

## Hosted service

- REST base URL: https://readbell.muhibkarim.me
- Remote MCP (Streamable HTTP): https://readbell.muhibkarim.me/mcp
- Live Browser Console: https://readbell.muhibkarim.me/app
- Live setup instructions: https://readbell.muhibkarim.me/SKILL.md
- Quickstart: https://readbell.muhibkarim.me/llms.txt

1. Register once with `readbell_register` or `POST /v1/register`. Store `api_key` privately and send `Authorization: Bearer <api_key>` on authenticated REST or MCP calls (never put the key in hosted MCP tool arguments or URLs). Include a descriptive `User-Agent` header on programmatic HTTP requests (avoid bare `Python-urllib`).
2. Wrap authorized outgoing email with `readbell_wrap_email` or `POST /v1/track`. Default `pixel_mode: "clean"` uses a 2x2 transparent PNG (`/a/<id>.png`) to bypass naive 1x1 blockers; `"signature_badge"` appends a visible 16x16 footer badge for Spark-resilient tracking; `"classic"` uses a 1x1 GIF (`/p/<id>.gif`). Set `track_clicks: true` to track safe public HTTPS links. Send `tracked_html` as HTML through your existing mail provider (`is_html: true` where required). readBell does not send email.
3. Configure alerts via `readbell_configure_alerts`, `POST /v1/alerts`, or `https://readbell.muhibkarim.me/app`: supports Mailtrack-style `email` alerts (double opt-in verification), `ntfy`, `slack`, `discord`, `telegram`, live-verified `webhook`, and Browser Push.
4. Check `engagement_state`, `image_tracking_likely_blocked`, and `signal_note` with `readbell_get_email_status` or `GET /v1/emails/<email_id>`. Mark replies with `readbell_mark_replied` and mute threads with `readbell_mute_email`.

Open signals are estimates, not proof of reading; clients that hard-block remote images with zero clicks or replies produce `no_signal_yet`.

## Self-hosted service

Use the exact same 7 MCP tools and REST endpoints against your own Docker, Node 24, or Cloudflare Workers + D1 deployment. See the [readBell repository](https://github.com/muhib-karim/readbell) and [project site](https://muhib-karim.github.io/readbell/).
