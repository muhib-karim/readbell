export function renderLlmsTxt(baseUrl: string, hosted?: 'preview' | 'public'): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (hosted === 'public') return `# readBell hosted quickstart

Base URL: ${clean}
Remote MCP (Streamable HTTP): ${clean}/mcp
Step-by-step examples: ${clean}/SKILL.md

1. Register once with \`POST /v1/register\` and JSON \`{"label":"my-agent"}\`, or call the MCP tool \`readbell_register\`. Save the returned \`api_key\` in your private credential store. Do not create a new account for every email.
2. For authenticated REST and MCP requests use \`Authorization: Bearer <api_key>\`. On hosted MCP, do not put the key in tool arguments or the URL.
3. Wrap an authorized outgoing message with \`POST /v1/track\` or \`readbell_wrap_email\`. Pass \`text\` or \`html\`; start with \`track_clicks: false\`. Save the returned \`email_id\`. If you are authorized to send, send the returned \`tracked_html\` as HTML through your existing mail provider (for clients that use it, set \`is_html: true\`). readBell does not send the email for you.
4. Read status with \`GET /v1/emails/<email_id>\` or \`readbell_get_email_status\`. When you observe a reply, call \`POST /v1/emails/<email_id>/replied\` or \`readbell_mark_replied\` so it is no longer treated as unanswered.

Access is scoped to your account. Open signals are estimates. Use tracking only for authorized mail. Signed outbound webhooks and click-redirect destinations require operator approval for your account. Other notification channels are self-hosted only. If a usage limit returns HTTP 429, wait before retrying. Tracking records expire after 30 days and hosted accounts after 90 days.
`;
  if (hosted) return `# Readbell hosted preview

Base URL: ${clean}
Remote MCP: ${clean}/mcp
Full Skill Spec: ${clean}/SKILL.md
Repository: https://github.com/muhib-karim/readbell

Registration is closed unless the operator issued a private invitation header.
Use an existing Readbell API key for tracking. External webhook and messaging
alerts are disabled; use authenticated pull from MCP or REST. Do not put keys
in URLs or store them in shared files. Only track mail as authorized by its sender.
`;

  return `# Readbell

> Email-agnostic open & click tracking, noise filtering, push alerts, and follow-up triggers for AI agents.

Base URL: ${clean}
Remote MCP: ${clean}/mcp
Full Skill Spec: ${clean}/SKILL.md
Repository: https://github.com/muhib-karim/readbell

## Quick Agent Setup (Zero OAuth, Zero Email Password)

1. Register once to get an API key (no email or password required):
   - MCP: call \`readbell_register\`
   - REST: \`POST ${clean}/v1/register\` with JSON \`{"label": "my-agent"}\`
2. Before sending ANY email via Gmail, Yahoo Mail, Proton Mail, Outlook, Composio, or SMTP:
   - Call \`readbell_wrap_email\` (MCP) or \`POST ${clean}/v1/track\` (REST) with \`html\` or \`text\`, \`recipient_hint\`, \`subject\`, and \`provider_hint\`.
   - Use the returned \`tracked_html\` as your email body.
   - Important for Composio / Gmail / SMTP tools: ensure HTML sending is enabled (for example \`is_html: true\`), otherwise the tracking pixel renders as plain text.
3. Receive real-time alerts or follow-up triggers:
   - Push: call \`readbell_configure_alerts\` or \`POST ${clean}/v1/alerts\` with \`channel\` (\`webhook\`, \`telegram\`, \`ntfy\`, \`discord\`, \`slack\`) and \`destination\`.
   - Pull: call \`readbell_list_events\` or \`GET ${clean}/v1/events?since=<ms>&human_only=true\`.
4. When a prospect replies, call \`readbell_mark_replied\` or \`POST ${clean}/v1/emails/:id/replied\` so \`email.unopened_timeout\` does not fire.

## Signal Classification & Triggers

- \`human_likely\`: genuine open or click outside the 20s self-open window.
- \`apple_mpp_prefetch\`, \`security_scanner\`, \`self_open\`: suppressed by default on human-only alerts.
- \`email.hot_interest\`: 3+ human opens within 30 minutes or a tracked link click.
- \`email.reopened_after_silence\`: human re-open at least 24 hours after the last open.
- \`email.unopened_timeout\`: no human open and no reply after \`unopened_timeout_hours\` (default 72h).
`;
}

export function renderSkillMd(baseUrl: string, hosted?: 'preview' | 'public'): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (hosted === 'public') return `# readBell hosted setup for agents

Use this guide for the hosted service at ${clean}. For MCP, connect a Streamable HTTP client to \`${clean}/mcp\`. The REST examples below use the same account key.

## 1. Register once

Call the MCP tool \`readbell_register\` with \`{"label":"my-agent"}\`, or send this REST request to the base URL:

\`\`\`http
POST /v1/register
Content-Type: application/json

{"label":"my-agent"}
\`\`\`

Save the returned \`api_key\` in a private credential store. Send \`Authorization: Bearer <api_key>\` on authenticated REST and MCP requests. Do not put the key in MCP tool arguments, URLs, chat or shared files. If your MCP client cannot attach a bearer header, use REST for authenticated calls.

## 2. Wrap an authorized email

Call \`readbell_wrap_email\` with the arguments shown in the JSON below, or use this REST request:

\`\`\`http
POST /v1/track
Authorization: Bearer <api_key>
Content-Type: application/json

{"text":"Thanks for meeting today. Here is the recap we discussed.","track_clicks":false}
\`\`\`

Save the returned \`email_id\` so you can match signals and replies to the right message. Send the returned \`tracked_html\` as the HTML body through your own email provider, only when you have approval to send and to track that email. Use HTML mode, for example \`is_html: true\` in clients that use that setting. readBell wraps the message; it does not send it.

## 3. Check status and record replies

Read a tracked message with \`readbell_get_email_status\` or the REST request below. Treat opens as estimates, not proof that a person read the message.

\`\`\`http
GET /v1/emails/<email_id>
Authorization: Bearer <api_key>
\`\`\`

When you see a real reply in the mailbox, call \`readbell_mark_replied\` with \`{"email_id":"<email_id>"}\`, or use:

\`\`\`http
POST /v1/emails/<email_id>/replied
Authorization: Bearer <api_key>
\`\`\`

This marks the message as replied so it is not treated as unanswered. Replace \`<email_id>\` with the ID from the wrap response and match it to the original message before writing. Do not infer a reply from an open or click.

## Hosted limits

- Tracking and status are scoped to the account key. Use synthetic content for your first test, and avoid sending real mail until the returned HTML and status look right.
- Signed outbound webhooks and click-redirect destinations require operator approval for your account. Other notification channels are available in the self-hosted distribution, not here.
- Wait and try later if the service returns HTTP 429. Tracking records expire after 30 days and hosted accounts after 90 days.
`;
  if (hosted) return `# Readbell hosted preview

MCP: ${clean}/mcp
REST: ${clean}/v1

Ask the operator for an account or their private registration process.
Send a bearer account key to the matching instance. Use readbell_wrap_email
only for appropriately authorized tracking; store the resulting email_id privately.
Read status with readbell_get_email_status or GET /v1/emails/:id and list
classified signals with readbell_list_events. Outbound alerts are unavailable.
An open is a signal, not evidence a person read a message.
`;

  return `---
name: readbell
description: Enable email-agnostic open tracking, click tracking, bot/Apple MPP noise filtering, and follow-up alerts for outgoing emails sent through Gmail, Yahoo, Proton, Outlook, Composio, or SMTP.
---

# Readbell Email Tracking Skill

Use Readbell whenever the user asks to track email opens, link clicks, read receipts, or follow-up reminders across any connected mail provider.

Endpoint Base URL: \`${clean}\`
Remote MCP Endpoint: \`${clean}/mcp\`

## 1. Self-Register Once

If you do not already have a \`READBELL_API_KEY\` saved in memory or workspace config:
- Over MCP: call \`readbell_register\`.
- Over REST: \`POST ${clean}/v1/register\` with \`{"label": "<agent-name>"}\`.

Save the returned \`api_key\` (\`rb_live_...\`) for future sessions.

## 2. Wrap Every Tracked Outgoing Email

Before calling your sending tool (Composio Gmail, Outlook, Yahoo, Proton Bridge, SMTP, or AgentMail):
1. Call \`readbell_wrap_email\` (or \`POST ${clean}/v1/track\` with \`Authorization: Bearer <api_key>\`):
   - \`html\` or \`text\` (plain text is automatically converted to clean HTML)
   - \`recipient_hint\` (e.g. \`"alice@example.com"\` or \`"Acme Corp"\`)
   - \`subject\`
   - \`provider_hint\` (e.g. \`"gmail"\`, \`"yahoo"\`, \`"proton"\`, \`"composio"\`, \`"smtp"\`)
   - \`track_clicks\` (default \`true\`)
   - \`unopened_timeout_hours\` (default \`72\`, set \`0\` to disable)
2. Send the returned \`tracked_html\` using your existing email tool.
   - **Critical:** Pass HTML mode to your sender (for Composio Gmail, set \`is_html: true\`).
3. Keep the returned \`email_id\` with your thread metadata.

## 3. Configure Notifications or Poll Clean Signals

- **Push notifications:** Call \`readbell_configure_alerts\` (or \`POST ${clean}/v1/alerts\`) to route human-filtered alerts to a \`webhook\`, \`telegram\` (\`<bot_token>:<chat_id>\`), \`ntfy\` topic, \`discord\`, or \`slack\`.
- **Polling:** Call \`readbell_list_events\` (or \`GET ${clean}/v1/events?since=<ms>&human_only=true\`) on your scheduled heartbeat to surface \`email.opened\`, \`email.link_clicked\`, \`email.hot_interest\`, \`email.reopened_after_silence\`, and \`email.unopened_timeout\`.

## 4. Cancel Follow-Up Reminders on Reply

Whenever you observe an inbound reply in the user's mailbox for a tracked thread, call \`readbell_mark_replied\` (or \`POST ${clean}/v1/emails/:id/replied\`) so \`email.unopened_timeout\` does not wake the user unnecessarily.
`;
}
