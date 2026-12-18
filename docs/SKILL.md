---
name: readbell
description: Check email engagement signals and follow-up triggers via MCP or REST for authorized outgoing email. Use the hosted service or self-host readBell.
---

# readBell email engagement skill

## Hosted service

- REST base URL: https://readbell.muhibkarim.me
- Remote MCP (Streamable HTTP): https://readbell.muhibkarim.me/mcp
- Live setup instructions: https://readbell.muhibkarim.me/SKILL.md
- Quickstart: https://readbell.muhibkarim.me/llms.txt

1. Use the existing account key if available. Otherwise, register once with `readbell_register` or `POST /v1/register`. Store the returned key privately. Send it in the `Authorization: Bearer <api_key>` header for authenticated REST or MCP calls; never put it in tool arguments, URLs, chat or shared files. Use REST if the MCP client cannot set the header.
2. When authorized to send and track an email, use `readbell_wrap_email` or `POST /v1/track`, with `track_clicks: false` to start. Save the returned `email_id` and send `tracked_html` as HTML through the existing mail provider. readBell does not send the email.
3. Check the message with `readbell_get_email_status` or `GET /v1/emails/<email_id>`. Open signals are estimates, not proof of reading. If a reply arrives, call `readbell_mark_replied` or `POST /v1/emails/<email_id>/replied`.

Click destinations and signed outbound webhook destinations require operator approval on hosted accounts. Telegram, ntfy, Discord and Slack push channels are self-hosted only.

## Self-hosted service

Use the same MCP or REST workflow against your own instance. For Docker, Node, Cloudflare Workers + D1 and self-host-only options, see the [readBell repository](https://github.com/muhib-karim/readbell) and [project site](https://muhib-karim.github.io/readbell/).
