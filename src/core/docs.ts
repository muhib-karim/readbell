export function renderLlmsTxt(baseUrl: string, hosted?: 'preview' | 'public', emailAlerts = false): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (hosted === 'public') {
    return `# readBell hosted quickstart (v0.2.1)

Base URL: ${clean}
Remote MCP (Streamable HTTP, 8 tools): ${clean}/mcp
Live Browser Console: ${clean}/app
Step-by-step examples: ${clean}/SKILL.md

1. Register once with \`POST /v1/register\` (\`Content-Type: application/json\`, body \`{"label":"my-agent"}\`), or call the MCP tool \`readbell_register\`. Save the returned \`api_key\` in your private credential store. Send a descriptive \`User-Agent\` header (avoid bare \`Python-urllib\`).
2. For authenticated REST and MCP requests use \`Authorization: Bearer <api_key>\`. On hosted MCP, do not put the key in tool arguments or the URL.
3. Wrap an authorized outgoing message for Gmail, Spark, Yahoo, Proton, Outlook, Composio, or SMTP with \`POST /v1/track\` or \`readbell_wrap_email\`. Pass \`text\` or \`html\`, choose \`pixel_mode\`: \`"clean"\` (default 2x2 transparent PNG, avoids 1x1 blockers), \`"signature_badge"\` (visible 16x16 Spark-resilient footer badge), or \`"classic"\` (1x1 GIF). Safe public HTTPS links are rewritten when \`track_clicks: true\`; \`self_open_window_seconds\` defaults to \`5\`. Save \`email_id\` and send \`tracked_html\` as HTML (\`is_html: true\`) through your existing mail provider. readBell does not send email for you.
4. Configure notifications via \`POST /v1/alerts\`, \`readbell_configure_alerts\`, or \`${clean}/app\`: supports \`ntfy\`, \`slack\`, \`discord\`, \`telegram\`, and verified \`webhook\`. Hosted ntfy delivery is best effort and subject to provider rate limits. The hosted Console polls and can notify while its tab stays open. ${emailAlerts ? 'Email alerts require address confirmation and are subject to shared daily limits; use another channel as a backup.' : 'Email alerts are unavailable on this instance.'}
5. Manage tracking with all 8 MCP tools: \`readbell_register\`, \`readbell_wrap_email\`, \`readbell_list_emails\` (\`GET /v1/emails\`), \`readbell_get_email_status\` (\`GET /v1/emails/<email_id>\`), \`readbell_list_events\` (\`GET /v1/events\`), \`readbell_configure_alerts\`, \`readbell_mark_replied\` (\`POST /v1/emails/<email_id>/replied\`), and \`readbell_mute_email\` (\`POST /v1/emails/<email_id>/mute\`).

Signal honesty: opens depend on remote image loading (blocked by default in Spark for 1x1 pixels and in Thunderbird/Outlook Classic). \`no_signal_yet\` never means unread, and \`human_likely\` is a probabilistic indicator, not proof a person read the email. Tracked email and event records expire after 30 days; inactive free accounts expire after 90 days (active Pro accounts do not expire).
`;
  }

  if (hosted) {
    return `# readBell hosted preview

Base URL: ${clean}
Remote MCP: ${clean}/mcp
Full Skill Spec: ${clean}/SKILL.md
Repository: https://github.com/muhib-karim/readbell

Registration is closed unless the operator issued a private invitation header.
Use an existing readBell API key for tracking. External webhook and messaging
alerts are disabled; use authenticated pull from MCP or REST. Do not put keys
in URLs or store them in shared files. Only track mail as authorized by its sender.
`;
  }

  return `# readBell

> Online email-agnostic open & click tracking, bot/Apple MPP noise filtering, email & push alerts, live console, and follow-up triggers for AI agents (v0.2.1).

Base URL: ${clean}
Remote MCP (8 tools): ${clean}/mcp
Live Browser Console: ${clean}/app
Full Skill Spec: ${clean}/SKILL.md
Repository: https://github.com/muhib-karim/readbell

## Quick Agent Setup (Zero OAuth, Zero Email Password)

1. Register once to get an API key (no email or password required):
   - MCP: call \`readbell_register\`
   - REST: \`POST ${clean}/v1/register\` with \`Content-Type: application/json\` and JSON \`{"label": "my-agent"}\` (use a descriptive \`User-Agent\` header).
2. Before sending ANY email via Gmail, Spark, Yahoo Mail, Proton Mail, Outlook, Composio, or SMTP:
   - Call \`readbell_wrap_email\` (MCP) or \`POST ${clean}/v1/track\` (REST) with \`html\` or \`text\`, \`recipient_hint\`, \`subject\`, \`provider_hint\`, \`pixel_mode\` (\`"clean"\` default, \`"signature_badge"\` for Spark-resilient visible icon, or \`"classic"\`), and optional \`self_open_window_seconds\` (default \`5\`).
   - Send the returned \`tracked_html\` as your HTML email body (\`is_html: true\` in Composio/Gmail/SMTP tools).
3. Configure real-time notifications or use the Live Console (${clean}/app):
   - Push / Email: call \`readbell_configure_alerts\` or \`POST ${clean}/v1/alerts\` with \`channel\` (\`email\`, \`webhook\`, \`telegram\`, \`ntfy\`, \`discord\`, \`slack\`) and \`destination\`, plus \`cooldown_minutes\` (default 15). Outbound \`email\` alerts require \`SMTP_*\` or \`EMAIL_*\` transport configuration when self-hosting.
   - Pull / Stream: \`readbell_list_emails\` (\`GET ${clean}/v1/emails\`), \`readbell_list_events\` (\`GET ${clean}/v1/events?since=<ms>&human_only=true\`), or SSE \`GET ${clean}/v1/stream\`.
4. When a prospect replies, call \`readbell_mark_replied\` or \`POST ${clean}/v1/emails/:id/replied\` so \`email.unopened_timeout\` does not fire. Mute threads with \`readbell_mute_email\`.

## Signal Classification & Honesty

- \`human_likely\`: likely human open or browser click outside scanner/self-open windows (probabilistic indicator, not proof of reading).
- \`apple_mpp_prefetch\`, \`privacy_proxy_prefetch\`, \`security_scanner\`, \`self_open\`: suppressed by default on human-only alerts.
- \`no_signal_yet\` never guarantees unread: clients like Thunderbird or Outlook Classic block all remote images by default. Pair with \`track_clicks: true\` or \`pixel_mode: "signature_badge"\`.
`;
}

export function renderSkillMd(baseUrl: string, hosted?: 'preview' | 'public', emailAlerts = false): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (hosted === 'public') {
    return `# readBell hosted setup for agents (v0.2.1)

Use this guide for the hosted service at ${clean}. Connect Streamable HTTP MCP clients to \`${clean}/mcp\` (8 tools) or manage alerts visually at \`${clean}/app\`. Send a descriptive \`User-Agent\` header (e.g. \`my-agent/1.0\`; avoid bare \`Python-urllib\`).

## 1. Register once

Call \`readbell_register\` with \`{"label":"my-agent"}\`, or:

\`\`\`http
POST /v1/register
Content-Type: application/json
User-Agent: my-agent/1.0

{"label":"my-agent"}
\`\`\`

Save \`api_key\` privately and pass \`Authorization: Bearer <api_key>\` on authenticated REST and MCP calls. Never put the key in hosted MCP tool arguments or URLs.

## 2. Wrap an authorized email

Call \`readbell_wrap_email\` or \`POST /v1/track\` (works across Gmail, Spark, Yahoo, Proton, Outlook, Composio, and SMTP):

\`\`\`http
POST /v1/track
Authorization: Bearer <api_key>
Content-Type: application/json

{
  "text": "Thanks for meeting today. Review the recap: https://example.com/recap",
  "subject": "Meeting recap",
  "recipient_hint": "alice@example.com",
  "provider_hint": "gmail",
  "pixel_mode": "clean",
  "track_clicks": true,
  "self_open_window_seconds": 5
}
\`\`\`

Tracking modes:
- \`"clean"\` (default): embeds a 2x2 transparent PNG (\`/a/<id>.png\`, >180B, no \`width="1"\` or \`opacity:0\`) to avoid naive 1x1 pixel blockers.
- \`"signature_badge"\`: appends a visible 16x16 readBell footer badge (\`/a/b_<id>.png\`) for Spark-resilient tracking.
- \`"classic"\`: 1x1 transparent GIF (\`/p/<id>.gif\`).

Send \`tracked_html\` as HTML through your mail provider (\`is_html: true\` when required). readBell does not send emails for you. Pass \`privacy_mode: true\` to skip storing \`subject\`/\`recipient_hint\`.

## 3. Configure hosted notifications

Use \`${clean}/app\` for open-tab notifications or call \`readbell_configure_alerts\` / \`POST /v1/alerts\`. ${emailAlerts ? 'Choose `email` and confirm your address through the verification message before sending a test. Hosted email has shared daily limits; use another channel as a backup.' : 'Email alerts are unavailable on this instance; a self-hosted instance can provide them with its own email transport.'}
- \`ntfy\`, \`slack\`, \`discord\`, \`telegram\`: self-serve preset push channels. Hosted ntfy delivery is best effort and subject to provider rate limits.
- \`webhook\`: custom HTTPS endpoint verified live via challenge-response (\`POST {"type":"readbell.webhook.verify","challenge":"..."}\` -> HTTP 200 \`{"challenge":"..."}\`).

## 4. List emails, check status, poll events, replies, and muting

The 8 MCP tools map directly to REST:
- \`readbell_register\` / \`POST /v1/register\`
- \`readbell_wrap_email\` / \`POST /v1/track\`
- \`readbell_list_emails\` / \`GET /v1/emails\`
- \`readbell_get_email_status\` / \`GET /v1/emails/<email_id>\` (returns \`engagement_state\`, \`image_tracking_likely_blocked\`, and \`signal_note\`)
- \`readbell_list_events\` / \`GET /v1/events\`
- \`readbell_configure_alerts\` / \`POST /v1/alerts\`
- \`readbell_mark_replied\` / \`POST /v1/emails/<email_id>/replied\`
- \`readbell_mute_email\` / \`POST /v1/emails/<email_id>/mute\`

Retention & honesty: Tracked email and event records expire after 30 days; inactive free accounts expire after 90 days (active Pro accounts do not expire). \`no_signal_yet\` does not prove an email was unread (remote images may be blocked), and \`human_likely\` is an estimate, not proof of reading.
`;
  }

  if (hosted) {
    return `# readBell hosted preview

MCP: ${clean}/mcp
REST: ${clean}/v1

Ask the operator for an account or their private registration process.
Send a bearer account key to the matching instance. Use readbell_wrap_email
only for appropriately authorized tracking; store the resulting email_id privately.
List emails with readbell_list_emails, read status with readbell_get_email_status
or GET /v1/emails/:id, and list classified signals with readbell_list_events.
Outbound alerts are unavailable. An open is a signal, not evidence a person read a message.
`;
  }

  return `---
name: readbell
description: Enable online email open tracking, click tracking, bot/Apple MPP noise filtering, email & push alerts, live console, and follow-up reminders across Gmail, Spark, Yahoo, Proton, Outlook, Composio, or SMTP.
---

# readBell Email Engagement Skill (v0.2.1)

Endpoint Base URL: \`${clean}\`
Remote MCP Endpoint (8 tools): \`${clean}/mcp\`
Live Browser Console: \`${clean}/app\`

## 1. Self-Register Once

- Over MCP: call \`readbell_register\`.
- Over REST: \`POST ${clean}/v1/register\` with \`Content-Type: application/json\` and \`{"label": "my-agent"}\` (use a descriptive \`User-Agent\` header).

Save the returned \`api_key\` (\`rb_live_...\`) securely.

## 2. Wrap Every Tracked Outgoing Email

Before calling your sending tool (Gmail, Spark, Yahoo, Proton Bridge, Outlook, Composio, SMTP, or AgentMail):
1. Call \`readbell_wrap_email\` (or \`POST ${clean}/v1/track\` with \`Authorization: Bearer <api_key>\`):
   - \`html\` or \`text\`
   - \`recipient_hint\`, \`subject\`, \`provider_hint\`
   - \`pixel_mode\`: \`"clean"\` (default 2x2 transparent PNG), \`"signature_badge"\` (visible 16x16 footer badge), or \`"classic"\` (1x1 GIF)
   - \`track_clicks\` (default \`true\`)
   - \`self_open_window_seconds\` (default \`5\`)
   - \`unopened_timeout_hours\` (default \`72\`, set \`0\` to disable)
2. Send \`tracked_html\` as HTML through your mail tool (\`is_html: true\` in Composio Gmail).
3. Keep \`email_id\` with your thread metadata.

## 3. Configure Notifications or Open /app Console

- **Email & Push Alerts:** Call \`readbell_configure_alerts\` (or \`POST ${clean}/v1/alerts\`) with \`channel\`: \`email\` (double opt-in; requires outbound email transport \`SMTP_*\` / \`EMAIL_*\` when self-hosting), \`webhook\`, \`telegram\`, \`ntfy\`, \`discord\`, or \`slack\`, plus \`cooldown_minutes\` (default 15). Test any target with \`action: "test"\`.
- **Live Browser Console:** Open \`${clean}/app\` for open-tab browser notifications, wrapped email status, mute/reply buttons, and channel setup.
- **Listing / Polling / Stream:** \`readbell_list_emails\` (\`GET ${clean}/v1/emails\`), \`readbell_list_events\` (\`GET ${clean}/v1/events?since=<ms>&human_only=true\`), or SSE \`GET ${clean}/v1/stream\`.

## 4. Replies, Muting & Signal Honesty

- Call \`readbell_get_email_status\` (or \`GET ${clean}/v1/emails/:id\`) to inspect \`engagement_state\`, \`image_tracking_likely_blocked\`, and \`signal_note\`.
- Call \`readbell_mark_replied\` (or \`POST ${clean}/v1/emails/:id/replied\`) when a reply arrives.
- Call \`readbell_mute_email\` (or \`POST ${clean}/v1/emails/:id/mute\`) to silence alerts for one thread.
- Always treat \`human_likely\` as a probabilistic indicator and \`no_signal_yet\` as inconclusive when remote images are blocked.
`;
}
