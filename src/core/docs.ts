export function renderLlmsTxt(baseUrl: string, hosted?: 'preview' | 'public'): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (hosted === 'public') {
    return `# readBell hosted quickstart

Base URL: ${clean}
Remote MCP (Streamable HTTP): ${clean}/mcp
Live Browser Console: ${clean}/app
Step-by-step examples: ${clean}/SKILL.md

1. Register once with \`POST /v1/register\` and JSON \`{"label":"my-agent"}\`, or call the MCP tool \`readbell_register\`. Save the returned \`api_key\` in your private credential store. Send a descriptive \`User-Agent\` header (avoid bare \`Python-urllib\`).
2. For authenticated REST and MCP requests use \`Authorization: Bearer <api_key>\`. On hosted MCP, do not put the key in tool arguments or the URL.
3. Wrap an authorized outgoing message with \`POST /v1/track\` or \`readbell_wrap_email\`. Pass \`text\` or \`html\`, choose \`pixel_mode\`: \`"clean"\` (default 2x2 transparent PNG, avoids 1x1 blockers), \`"signature_badge"\` (visible 16x16 Spark-resilient footer badge), or \`"classic"\` (1x1 GIF). Safe public HTTPS links are rewritten when \`track_clicks: true\`. Save \`email_id\` and send \`tracked_html\` as HTML (\`is_html: true\`) through your existing mail provider. readBell does not send email for you.
4. Configure notifications via \`POST /v1/alerts\`, \`readbell_configure_alerts\`, or \`${clean}/app\`: supports Mailtrack-style \`email\` (double opt-in verification), \`ntfy\`, \`slack\`, \`discord\`, \`telegram\`, and live-verified \`webhook\`, plus Browser Push in \`${clean}/app\`.
5. Check engagement with \`GET /v1/emails/<email_id>\` or \`readbell_get_email_status\`. When you observe a reply, call \`POST /v1/emails/<email_id>/replied\` or \`readbell_mark_replied\`; mute noisy threads with \`POST /v1/emails/<email_id>/mute\` or \`readbell_mute_email\`.

Signal honesty: opens depend on remote image loading (blocked by default in Spark for 1x1 pixels and in Thunderbird/Outlook Classic). \`no_signal_yet\` never means unread, and \`human_likely\` is a probabilistic indicator, not proof a person read the email. Tracking records expire after 30 days (90 days for free accounts).
`;
  }

  if (hosted) {
    return `# Readbell hosted preview

Base URL: ${clean}
Remote MCP: ${clean}/mcp
Full Skill Spec: ${clean}/SKILL.md
Repository: https://github.com/muhib-karim/readbell

Registration is closed unless the operator issued a private invitation header.
Use an existing Readbell API key for tracking. External webhook and messaging
alerts are disabled; use authenticated pull from MCP or REST. Do not put keys
in URLs or store them in shared files. Only track mail as authorized by its sender.
`;
  }

  return `# readBell

> Email-agnostic open & click tracking, bot/Apple MPP noise filtering, email & push alerts, live console, and follow-up triggers for AI agents.

Base URL: ${clean}
Remote MCP: ${clean}/mcp
Live Browser Console: ${clean}/app
Full Skill Spec: ${clean}/SKILL.md
Repository: https://github.com/muhib-karim/readbell

## Quick Agent Setup (Zero OAuth, Zero Email Password)

1. Register once to get an API key (no email or password required):
   - MCP: call \`readbell_register\`
   - REST: \`POST ${clean}/v1/register\` with JSON \`{"label": "my-agent"}\` (use a descriptive \`User-Agent\` header).
2. Before sending ANY email via Gmail, Yahoo Mail, Proton Mail, Outlook, Composio, or SMTP:
   - Call \`readbell_wrap_email\` (MCP) or \`POST ${clean}/v1/track\` (REST) with \`html\` or \`text\`, \`recipient_hint\`, \`subject\`, \`provider_hint\`, and \`pixel_mode\` (\`"clean"\` default, \`"signature_badge"\` for Spark-resilient visible icon, or \`"classic"\`).
   - Send the returned \`tracked_html\` as your HTML email body (\`is_html: true\` in Composio/Gmail/SMTP tools).
3. Configure real-time notifications or use the Live Console (${clean}/app):
   - Push / Email: call \`readbell_configure_alerts\` or \`POST ${clean}/v1/alerts\` with \`channel\` (\`email\`, \`webhook\`, \`telegram\`, \`ntfy\`, \`discord\`, \`slack\`) and \`destination\`, plus \`cooldown_minutes\` (default 15).
   - Pull / Stream: \`readbell_list_events\`, \`GET ${clean}/v1/events?since=<ms>&human_only=true\`, or SSE \`GET ${clean}/v1/stream\`.
4. When a prospect replies, call \`readbell_mark_replied\` or \`POST ${clean}/v1/emails/:id/replied\` so \`email.unopened_timeout\` does not fire. Mute threads with \`readbell_mute_email\`.

## Signal Classification & Honesty

- \`human_likely\`: likely human open or browser click outside scanner/self-open windows (probabilistic indicator, not proof of reading).
- \`apple_mpp_prefetch\`, \`privacy_proxy_prefetch\`, \`security_scanner\`, \`self_open\`: suppressed by default on human-only alerts.
- \`no_signal_yet\` never guarantees unread: clients like Thunderbird or Outlook Classic block all remote images by default. Pair with \`track_clicks: true\` or \`pixel_mode: "signature_badge"\`.
`;
}

export function renderSkillMd(baseUrl: string, hosted?: 'preview' | 'public'): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (hosted === 'public') {
    return `# readBell hosted setup for agents

Use this guide for the hosted service at ${clean}. Connect Streamable HTTP MCP clients to \`${clean}/mcp\` or manage alerts visually at \`${clean}/app\`. Send a descriptive \`User-Agent\` header (e.g. \`my-agent/1.0\`; avoid bare \`Python-urllib\`).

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

Call \`readbell_wrap_email\` or \`POST /v1/track\`:

\`\`\`http
POST /v1/track
Authorization: Bearer <api_key>
Content-Type: application/json

{
  "text": "Thanks for meeting today. Review the recap: https://example.com/recap",
  "subject": "Meeting recap",
  "recipient_hint": "alice@example.com",
  "pixel_mode": "clean",
  "track_clicks": true
}
\`\`\`

Tracking modes:
- \`"clean"\` (default): embeds a 2x2 transparent PNG (\`/a/<id>.png\`, >180B, no \`width="1"\` or \`opacity:0\`) to avoid naive 1x1 pixel blockers.
- \`"signature_badge"\`: appends a visible 16x16 readBell footer badge (\`/a/b_<id>.png\`) for Spark-resilient tracking.
- \`"classic"\`: 1x1 transparent GIF (\`/p/<id>.gif\`).

Send \`tracked_html\` as HTML through your mail provider (\`is_html: true\` when required). readBell does not send emails for you. Pass \`privacy_mode: true\` to skip storing \`subject\`/\`recipient_hint\`.

## 3. Configure Mailtrack-style email & push alerts

Use \`${clean}/app\` in a browser (supports Browser Push) or call \`readbell_configure_alerts\` / \`POST /v1/alerts\`:
- \`email\`: sends a double opt-in verification link before activating alerts (includes 1-click Mute & RFC 8058 Unsubscribe).
- \`ntfy\`, \`slack\`, \`discord\`, \`telegram\`: self-serve preset push channels.
- \`webhook\`: custom HTTPS endpoint verified live via challenge-response (\`POST {"type":"readbell.webhook.verify","challenge":"..."}\` -> HTTP 200 \`{"challenge":"..."}\`).

## 4. Check status, replies, and muting

Call \`readbell_get_email_status\` / \`GET /v1/emails/<email_id>\` to read \`engagement_state\`, \`image_tracking_likely_blocked\`, and \`signal_note\`.
- Note: \`no_signal_yet\` does not prove an email was unread (remote images may be blocked), and \`human_likely\` is an estimate, not proof of reading.
- Call \`readbell_mark_replied\` / \`POST /v1/emails/<email_id>/replied\` when a reply arrives.
- Call \`readbell_mute_email\` / \`POST /v1/emails/<email_id>/mute\` to silence alerts for one thread.
`;
  }

  if (hosted) {
    return `# Readbell hosted preview

MCP: ${clean}/mcp
REST: ${clean}/v1

Ask the operator for an account or their private registration process.
Send a bearer account key to the matching instance. Use readbell_wrap_email
only for appropriately authorized tracking; store the resulting email_id privately.
Read status with readbell_get_email_status or GET /v1/emails/:id and list
classified signals with readbell_list_events. Outbound alerts are unavailable.
An open is a signal, not evidence a person read a message.
`;
  }

  return `---
name: readbell
description: Enable email-agnostic open tracking, click tracking, bot/Apple MPP noise filtering, email & push alerts, live console, and follow-up reminders across Gmail, Yahoo, Proton, Outlook, Composio, or SMTP.
---

# readBell Email Engagement Skill

Endpoint Base URL: \`${clean}\`
Remote MCP Endpoint: \`${clean}/mcp\`
Live Browser Console: \`${clean}/app\`

## 1. Self-Register Once

- Over MCP: call \`readbell_register\`.
- Over REST: \`POST ${clean}/v1/register\` with \`{"label": "my-agent"}\` (use a descriptive \`User-Agent\` header).

Save the returned \`api_key\` (\`rb_live_...\`) securely.

## 2. Wrap Every Tracked Outgoing Email

Before calling your sending tool (Composio Gmail, Outlook, Yahoo, Proton Bridge, SMTP, or AgentMail):
1. Call \`readbell_wrap_email\` (or \`POST ${clean}/v1/track\` with \`Authorization: Bearer <api_key>\`):
   - \`html\` or \`text\`
   - \`recipient_hint\`, \`subject\`, \`provider_hint\`
   - \`pixel_mode\`: \`"clean"\` (default 2x2 transparent PNG), \`"signature_badge"\` (visible 16x16 footer badge), or \`"classic"\` (1x1 GIF)
   - \`track_clicks\` (default \`true\`)
   - \`unopened_timeout_hours\` (default \`72\`, set \`0\` to disable)
2. Send \`tracked_html\` as HTML through your mail tool (\`is_html: true\` in Composio Gmail).
3. Keep \`email_id\` with your thread metadata.

## 3. Configure Notifications or Open /app Console

- **Email & Push Alerts:** Call \`readbell_configure_alerts\` (or \`POST ${clean}/v1/alerts\`) with \`channel\`: \`email\` (double opt-in), \`webhook\`, \`telegram\`, \`ntfy\`, \`discord\`, or \`slack\`, plus \`cooldown_minutes\` (default 15). Test any target with \`action: "test"\`.
- **Live Browser Console:** Open \`${clean}/app\` for Browser Push Notifications, wrapped email status, mute/reply buttons, and channel setup.
- **Polling / Stream:** \`readbell_list_events\`, \`GET ${clean}/v1/events?since=<ms>&human_only=true\`, or SSE \`GET ${clean}/v1/stream\`.

## 4. Replies, Muting & Signal Honesty

- Call \`readbell_mark_replied\` (or \`POST ${clean}/v1/emails/:id/replied\`) when a reply arrives.
- Call \`readbell_mute_email\` (or \`POST ${clean}/v1/emails/:id/mute\`) to silence alerts for one thread.
- Always treat \`human_likely\` as a probabilistic indicator and \`no_signal_yet\` as inconclusive when remote images are blocked.
`;
}
