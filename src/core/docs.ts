export function renderLlmsTxt(baseUrl: string, hosted?: 'preview' | 'public'): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (hosted === 'public') return `# Readbell hosted

Base URL: ${clean}
Remote MCP: ${clean}/mcp
Service uses bounded public registration and bearer account keys. Changes and
reads are account-scoped. Use tracking only for authorized mail. Open signals
are estimates. Configuring signed outbound webhooks or click redirect destinations
requires operator approval for that account. Other notification channels remain
in the self-hosted distribution. Tracking records expire after 30 days and hosted
accounts expire after 90 days. Never include private URLs or keys in shared files.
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
  if (hosted === 'public') return `# Readbell hosted

Base URL: ${clean}
Remote MCP: ${clean}/mcp
Service uses bounded public registration and bearer account keys. Changes and
reads are account-scoped. Use tracking only for authorized mail. Open signals
are estimates. Configuring signed outbound webhooks or click redirect destinations
requires operator approval for that account. Other notification channels remain
in the self-hosted distribution. Tracking records expire after 30 days and hosted
accounts expire after 90 days. Never include private URLs or keys in shared files.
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
