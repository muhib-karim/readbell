---
name: readbell
description: Enable email-agnostic open tracking, click tracking, Apple MPP/bot noise filtering, push notifications, and follow-up triggers for outgoing emails across Gmail, Yahoo, Proton, Outlook, Composio, and SMTP.
---

# Readbell Email Tracking Skill

Use Readbell whenever the user wants read receipts, link click tracking, instant push alerts, or automatic follow-up triggers for emails sent by an AI agent across any connected mail provider.

Repository: https://github.com/muhib-karim/readbell
Project Site: https://muhib-karim.github.io/readbell

## 1. Point at a Readbell Endpoint

Readbell runs identically on Cloudflare Workers (`https://<worker>.workers.dev`) or Docker / Node (`http://localhost:8787`). Set `READBELL_BASE_URL` to your instance URL (or self-deploy in 1 click from the repo).

## 2. Self-Register Once (Zero OAuth, Zero Email/Password)

If you do not already have a `READBELL_API_KEY`:
- **MCP (`<BASE_URL>/mcp`):** call `readbell_register` with `{"label": "<agent-name>"}`.
- **REST:** `POST <BASE_URL>/v1/register` with `{"label": "<agent-name>"}`.

Store the returned `api_key` (`rb_live_...`) for future turns.

## 3. Wrap Tracked Outgoing Emails

Before calling your sending tool (Composio Gmail, Yahoo Mail, Proton Mail Bridge/SMTP, Outlook, or AgentMail):
1. Call `readbell_wrap_email` (MCP) or `POST <BASE_URL>/v1/track` (REST, `Authorization: Bearer <api_key>`) with:
   - `html` or `text` (plain text is converted to clean escaped HTML automatically; Readbell never stores email body text)
   - `recipient_hint` (e.g. `"alice@example.com"` or `"Acme Corp"`)
   - `subject`
   - `provider_hint` (`"gmail"`, `"yahoo"`, `"proton"`, `"composio"`, `"smtp"`)
   - `track_clicks` (default `true`; skips `mailto:`, `#`, and unsubscribe links)
   - `unopened_timeout_hours` (default `72`; `0` disables)
2. Send the returned `tracked_html` through your existing email tool.
   - **Important for Composio / Gmail / SMTP senders:** ensure HTML mode is enabled (for example `is_html: true`), otherwise the tracking pixel renders as plain text.
3. Save the returned `email_id` alongside the thread ID.

## 4. Configure Push Alerts or Poll Clean Signals

- **Push notifications:** Call `readbell_configure_alerts` (or `POST <BASE_URL>/v1/alerts`) to route human-filtered notifications to:
  - `webhook` (signed with HMAC-SHA256 `X-Readbell-Signature` when `secret` is provided)
  - `telegram` (`"<bot_token>:<chat_id>"`)
  - `ntfy` (topic name like `"my-readbell-alerts"` or custom ntfy URL)
  - `discord` or `slack` webhook URL
- **Polling:** Call `readbell_list_events` (or `GET <BASE_URL>/v1/events?since=<ms>&human_only=true`) to read `email.opened`, `email.link_clicked`, `email.hot_interest`, `email.reopened_after_silence`, and `email.unopened_timeout`.

## 5. Mark Replied When Inbound Mail Arrives

When you observe a reply in the user's mailbox for a tracked thread, call `readbell_mark_replied` (or `POST <BASE_URL>/v1/emails/:id/replied`) so `email.unopened_timeout` is cancelled cleanly.
