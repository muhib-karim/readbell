import type { Context } from 'hono';
import type { StorageAdapter } from '../db/adapter.js';
import type { AccountRecord } from '../types.js';
import {
  authenticateApiKey,
  getEmailStatus,
  markEmailReplied,
  muteEmail,
  registerAccount,
  serializeAlertTarget,
  serializeEmail,
  serializeEvent,
  ServiceError,
  wrapEmail,
} from '../core/service.js';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_SERVER_VERSION = '0.2.2';

const TOOL_DEFINITIONS = [
  {
    name: 'readbell_register',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description:
      'Self-register a new readBell agent account with zero OAuth or password and immediately receive an api_key (rb_live_...).',
    inputSchema: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          description: 'Optional label for this agent or harness (e.g., "my-agent", "claude-code").',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_wrap_email',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description:
      'Inject a tracking asset (clean 2x2 transparent PNG by default to avoid 1x1 blockers, optional visible 16x16 signature badge, or classic 1x1 GIF) and optional click-tracked HTTPS redirect links into outgoing HTML or plain-text email without storing message body content. Always send the returned tracked_html with is_html: true via Gmail, Yahoo, Proton, Outlook, Composio, or SMTP. When passing text instead of html, provide plain text (not Markdown — Markdown links like [text](url) will not be parsed). Returns skipped_links for any public URLs left unwrapped due to plan limits or policy.',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        html: { type: 'string', description: 'HTML body to instrument.' },
        text: { type: 'string', description: 'Plain-text body (not Markdown; auto-converted to clean HTML if html is omitted).' },
        recipient_hint: { type: 'string', description: 'Recipient email or label for alert summaries.' },
        subject: { type: 'string', description: 'Subject line for alert summaries.' },
        provider_hint: { type: 'string', description: 'Sender hint (gmail, yahoo, proton, outlook, composio, smtp).' },
        track_clicks: { type: 'boolean', description: 'Rewrite public https links for click tracking (default true).' },
        pixel_mode: {
          type: 'string',
          enum: ['clean', 'signature_badge', 'classic'],
          description: 'clean (default 2x2 transparent PNG), signature_badge (visible 16x16 Spark-resilient footer badge), or classic (1x1 GIF).',
        },
        badge_text: { type: 'string', description: 'Custom label text when pixel_mode is signature_badge (max 60 chars).' },
        privacy_mode: { type: 'boolean', description: 'If true, omit storing subject/recipient_hint/link labels.' },
        unopened_timeout_hours: {
          type: 'integer',
          description: 'Hours before emitting email.unopened_timeout if unopened, unclicked, and unreplied (default 72, 0 disables).',
        },
        self_open_window_seconds: {
          type: 'integer',
          description: 'Grace window in seconds after wrap where opens/non-gesture clicks are tagged self_open (default 5, 0 disables, max 300).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_list_emails',
    annotations: { readOnlyHint: true },
    description:
      'List recent tracked emails for the authenticated account with engagement_state, open/click counts, and proxy/blocked-image signals.',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        limit: { type: 'integer', description: 'Maximum emails to return (1-100, default 50).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_get_email_status',
    annotations: { readOnlyHint: true },
    description:
      'Inspect engagement_state, open/click counts, blocked-image inference, link telemetry, and classified events for an email_id. Note: open signals are probabilistic estimates, and no_signal_yet does not prove an email was unread.',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        email_id: { type: 'string', description: 'Tracked email identifier returned by readbell_wrap_email.' },
      },
      required: ['email_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_list_events',
    annotations: { readOnlyHint: true },
    description:
      'List recent open, click, hot_interest, reopened_after_silence, and unopened_timeout events (filters out Apple MPP / privacy proxies / scanners / self-opens when human_only is true). Note: human_likely is a probabilistic signal, not proof of reading.',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        since: { type: 'integer', description: 'Filter events created at or after this Unix epoch ms.' },
        email_id: { type: 'string', description: 'Optional filter for a single tracked email.' },
        human_only: { type: 'boolean', description: 'If true (default), exclude bots, Apple MPP prefetches, privacy proxies, and self-opens.' },
        limit: { type: 'integer', description: 'Maximum events to return (1-200, default 50).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_configure_alerts',
    annotations: { readOnlyHint: false, destructiveHint: true },
    description:
      'Add, list, test, or delete real-time notification destinations (email with double opt-in, ntfy, slack, discord, telegram, or live-verified webhook).',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        action: {
          type: 'string',
          enum: ['add', 'list', 'test', 'delete'],
          description: 'Add a destination, list destinations, send a test notification, or delete a destination.',
        },
        channel: {
          type: 'string',
          enum: ['email', 'webhook', 'telegram', 'ntfy', 'discord', 'slack'],
          description: 'Notification channel when adding a destination; availability depends on the server.',
        },
        destination: { type: 'string', description: 'Email address, HTTPS URL, ntfy topic, or "<bot_token>:<chat_id>" for Telegram.' },
        secret: { type: 'string', description: 'Optional HMAC-SHA256 signing secret for webhook channel.' },
        human_only: { type: 'boolean', description: 'Suppress bot/Apple MPP/self-open noise (default true).' },
        cooldown_minutes: { type: 'integer', description: 'Suppress repeat plain-open alerts for N minutes (0-1440, default 15).' },
        events: {
          type: 'array',
          items: {
            type: 'string',
            enum: [
              '*',
              'email.opened',
              'email.link_clicked',
              'email.hot_interest',
              'email.reopened_after_silence',
              'email.unopened_timeout',
            ],
          },
          description: 'Subscribed event types (default ["*"]).',
        },
        target_id: { type: 'string', description: 'Alert target ID (required when action is "delete" or "test").' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_mark_replied',
    annotations: { readOnlyHint: false, destructiveHint: true },
    description:
      'Mark a tracked email as replied so unopened follow-up timeouts are automatically cancelled.',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        email_id: { type: 'string', description: 'Tracked email identifier.' },
      },
      required: ['email_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_mute_email',
    annotations: { readOnlyHint: false, destructiveHint: false },
    description:
      'Mute or unmute outbound notifications for a specific tracked email_id while still recording events.',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        email_id: { type: 'string', description: 'Tracked email identifier.' },
        muted: { type: 'boolean', description: 'True to mute notifications (default true), false to unmute.' },
      },
      required: ['email_id'],
      additionalProperties: false,
    },
  },
] as const;

function jsonRpcResult(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function jsonRpcError(
  id: string | number | null | undefined,
  code: number,
  message: string
) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolOk(data: unknown) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

function toolErr(message: string) {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  };
}

function extractMcpApiKey(c: Context, args: Record<string, unknown>, hosted: boolean): string | null {
  if (!hosted && typeof args.api_key === 'string' && args.api_key.trim().length > 0) {
    return args.api_key.trim();
  }
  const auth = c.req.header('authorization');
  if (auth && /^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }
  if (hosted) return null;
  const queryToken = c.req.query('token');
  if (queryToken && queryToken.trim().length > 0) {
    return queryToken.trim();
  }
  return null;
}

async function resolveAuthenticatedAccount(
  storage: StorageAdapter,
  c: Context,
  args: Record<string, unknown>,
  hosted: boolean
): Promise<AccountRecord> {
  const rawKey = extractMcpApiKey(c, args, hosted);
  const account = await authenticateApiKey(storage, rawKey);
  if (!account) {
    throw new ServiceError(
      401,
      'unauthorized',
      hosted
        ? 'Valid readBell Authorization: Bearer header required.'
        : 'Valid readBell api_key required (pass api_key argument, Authorization: Bearer <key>, or ?token=<key>; call readbell_register first if needed).'
    );
  }
  return account;
}

function prefersEventStream(accept: string | undefined): boolean {
  if (!accept) return false;
  let sseQ = 0;
  let jsonQ = 0;
  for (const part of accept.split(',')) {
    const [rawType, ...params] = part.trim().split(';');
    const type = (rawType ?? '').trim().toLowerCase();
    let q = 1;
    for (const p of params) {
      const m = p.trim().match(/^q\s*=\s*([0-9.]+)$/i);
      if (m) {
        const parsed = Number(m[1]);
        if (Number.isFinite(parsed)) q = parsed;
      }
    }
    if (type === 'text/event-stream') sseQ = Math.max(sseQ, q);
    if (type === 'application/json') jsonQ = Math.max(jsonQ, q);
  }
  return sseQ > 0 && sseQ > jsonQ;
}

function stripApiKeyProp(tool: (typeof TOOL_DEFINITIONS)[number]) {
  if (!('api_key' in tool.inputSchema.properties)) return tool;
  const props = { ...tool.inputSchema.properties } as Record<string, unknown>;
  delete props.api_key;
  return {
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties: props,
    },
  };
}

export function createMcpHandlers(options: {
  storage: StorageAdapter;
  resolveBaseUrl: (c: Context) => string;
  hosted: boolean;
  publicHosted: boolean;
  emailAlerts: boolean;
  requireRegistration: (c: Context) => Promise<void>;
  track: (c: Context, account: AccountRecord, input: unknown) => ReturnType<typeof wrapEmail>;
  addAlert: (c: Context, account: AccountRecord, input: unknown) => Promise<ReturnType<typeof serializeAlertTarget>>;
  testAlert: (c: Context, account: AccountRecord, targetId: string) => Promise<Record<string, unknown>>;
}) {
  const {
    storage,
    resolveBaseUrl,
    hosted,
    publicHosted,
    emailAlerts,
    requireRegistration,
    track,
    addAlert,
    testAlert,
  } = options;

  const tools = hosted
    ? TOOL_DEFINITIONS.map((rawTool) => {
        const tool = stripApiKeyProp(rawTool);
        if (tool.name === 'readbell_register') {
          return {
            ...tool,
            description: publicHosted
              ? 'Create a hosted account, subject to signup limits. Keep its account key private and pass it via Authorization: Bearer <api_key>.'
              : 'Create an account with an operator-approved invitation. Pass the returned key via Authorization: Bearer <api_key>.',
          };
        }
        if (tool.name === 'readbell_configure_alerts') {
          return {
            ...tool,
            description: publicHosted
              ? `Add, list, test, or delete hosted notifications (ntfy, Slack, Discord, Telegram, and verified webhooks). Hosted ntfy delivery is best effort and subject to provider rate limits. ${emailAlerts ? 'Email alerts require address confirmation and are subject to shared daily limits.' : 'Email alerts are unavailable on this instance.'}`
              : 'List or remove previous configuration; outbound alerts are disabled in this preview.',
          };
        }
        return tool;
      })
    : TOOL_DEFINITIONS;

  const handleGet = (c: Context) => {
    if (prefersEventStream(c.req.header('accept'))) {
      return c.body(null, 405, { Allow: 'POST' });
    }
    const baseUrl = resolveBaseUrl(c);
    return c.json({
      name: 'readbell',
      version: MCP_SERVER_VERSION,
      protocol: 'mcp-streamable-http',
      protocolVersion: '2025-03-26',
      endpoint: `${baseUrl}/mcp`,
      ...(hosted
        ? {
            registration: publicHosted ? 'bounded_public' : 'invite_only',
            outbound_alerts: publicHosted ? 'self_serve_verified' : false,
          }
        : {}),
      tools: tools.map((t) => t.name),
    });
  };

  const handlePost = async (c: Context) => {
    let body: JsonRpcRequest;
    try {
      body = (await c.req.json()) as JsonRpcRequest;
    } catch {
      return c.json(jsonRpcError(null, -32700, 'Parse error: invalid JSON'), 400);
    }

    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      return c.json(jsonRpcError(body?.id, -32600, 'Invalid Request'), 400);
    }

    const { id, method } = body;
    const params = body.params ?? {};

    if (
      method === 'notifications/initialized' ||
      (id === undefined && method.startsWith('notifications/'))
    ) {
      return c.body(null, 202);
    }

    if (method === 'ping') {
      return c.json(jsonRpcResult(id, {}));
    }

    if (method === 'initialize') {
      return c.json(
        jsonRpcResult(id, {
          protocolVersion: '2025-03-26',
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'readbell',
            version: MCP_SERVER_VERSION,
          },
          instructions: publicHosted
            ? `readBell hosted: bounded signup, channel alerts via ntfy, Slack, Discord, Telegram, and verified webhooks. Hosted ntfy delivery is best effort and subject to provider rate limits. ${emailAlerts ? 'Email alerts require address confirmation and are subject to shared daily limits.' : 'Email alerts are unavailable on this instance.'} The /app Console polls and can notify while its tab stays open. Authenticate all non-register MCP tools with the HTTP header Authorization: Bearer <api_key> (api_key tool argument is disabled in hosted mode).`
            : hosted
              ? 'Hosted preview: registration requires an operator invitation header; outbound alerts are disabled. Authenticate tracking tools with the HTTP header Authorization: Bearer <api_key> (api_key tool argument is disabled in hosted mode).'
              : 'Call readbell_register once if you do not already have an api_key, then call readbell_wrap_email before sending emails through Gmail, Yahoo, Proton, Outlook, Composio, or SMTP (always with is_html: true).',
        })
      );
    }

    if (method === 'tools/list') {
      return c.json(jsonRpcResult(id, { tools }));
    }

    if (method === 'tools/call') {
      const toolName = typeof params.name === 'string' ? params.name : '';
      const rawArgs =
        params.arguments && typeof params.arguments === 'object'
          ? (params.arguments as Record<string, unknown>)
          : {};

      const baseUrl = resolveBaseUrl(c);

      try {
        if (toolName === 'readbell_register') {
          await requireRegistration(c);
          const result = await registerAccount(storage, baseUrl, {
            label: typeof rawArgs.label === 'string' ? rawArgs.label : undefined,
          });
          return c.json(
            jsonRpcResult(
              id,
              toolOk(
                hosted
                  ? {
                      ...result,
                      instructions:
                        'Store the api_key securely and pass it in the HTTP header Authorization: Bearer <api_key> for both REST and hosted MCP (api_key is omitted from hosted tool schemas). Open /app to manage notifications live.',
                    }
                  : result
              )
            )
          );
        }

        if (toolName === 'readbell_wrap_email') {
          const account = await resolveAuthenticatedAccount(storage, c, rawArgs, hosted);
          const { api_key: _ignored, ...wrapInput } = rawArgs;
          const result = await track(c, account, wrapInput);
          return c.json(jsonRpcResult(id, toolOk(result)));
        }

        if (toolName === 'readbell_list_emails') {
          const account = await resolveAuthenticatedAccount(storage, c, rawArgs, hosted);
          const limit =
            typeof rawArgs.limit === 'number' && Number.isFinite(rawArgs.limit)
              ? Math.max(1, Math.min(100, Math.floor(rawArgs.limit)))
              : 50;
          const emails = await storage.listEmailsByAccount(account.id, limit);
          return c.json(
            jsonRpcResult(
              id,
              toolOk({
                count: emails.length,
                emails: emails.map((email) => serializeEmail(email)),
              })
            )
          );
        }

        if (toolName === 'readbell_get_email_status') {
          const account = await resolveAuthenticatedAccount(storage, c, rawArgs, hosted);
          const emailId = typeof rawArgs.email_id === 'string' ? rawArgs.email_id : '';
          if (!emailId) {
            return c.json(jsonRpcResult(id, toolErr('email_id is required')));
          }
          const result = await getEmailStatus(storage, account, emailId);
          return c.json(jsonRpcResult(id, toolOk(result)));
        }

        if (toolName === 'readbell_list_events') {
          const account = await resolveAuthenticatedAccount(storage, c, rawArgs, hosted);
          const since =
            typeof rawArgs.since === 'number' && Number.isFinite(rawArgs.since)
              ? rawArgs.since
              : undefined;
          const emailId =
            typeof rawArgs.email_id === 'string' && rawArgs.email_id.trim()
              ? rawArgs.email_id.trim()
              : undefined;
          const humanOnly =
            typeof rawArgs.human_only === 'boolean' ? rawArgs.human_only : true;
          const limit =
            typeof rawArgs.limit === 'number' && Number.isFinite(rawArgs.limit)
              ? rawArgs.limit
              : 50;
          const events = await storage.listEvents({
            accountId: account.id,
            since,
            emailId,
            humanOnly,
            limit,
          });
          return c.json(
            jsonRpcResult(
              id,
              toolOk({
                human_only: humanOnly,
                count: events.length,
                events: events.map(serializeEvent),
              })
            )
          );
        }

        if (toolName === 'readbell_configure_alerts') {
          const account = await resolveAuthenticatedAccount(storage, c, rawArgs, hosted);
          const action = typeof rawArgs.action === 'string' ? rawArgs.action : '';

          if (action === 'list') {
            const targets = await storage.listAlertTargets(account.id);
            return c.json(
              jsonRpcResult(
                id,
                toolOk({ targets: targets.map(serializeAlertTarget) })
              )
            );
          }

          if (action === 'delete') {
            const targetId =
              typeof rawArgs.target_id === 'string' ? rawArgs.target_id : '';
            if (!targetId) {
              return c.json(
                jsonRpcResult(id, toolErr('target_id is required when action is "delete"'))
              );
            }
            const deleted = await storage.deleteAlertTarget(targetId, account.id);
            return c.json(jsonRpcResult(id, toolOk({ deleted, target_id: targetId })));
          }

          if (action === 'test') {
            const targetId =
              typeof rawArgs.target_id === 'string' ? rawArgs.target_id : '';
            if (!targetId) {
              return c.json(
                jsonRpcResult(id, toolErr('target_id is required when action is "test"'))
              );
            }
            const result = await testAlert(c, account, targetId);
            return c.json(jsonRpcResult(id, toolOk(result)));
          }

          if (action === 'add') {
            const { api_key: _ignored, action: _act, ...alertInput } = rawArgs;
            const created = await addAlert(c, account, alertInput);
            return c.json(jsonRpcResult(id, toolOk(created)));
          }

          return c.json(
            jsonRpcResult(id, toolErr('action must be "add", "list", "test", or "delete"'))
          );
        }

        if (toolName === 'readbell_mark_replied') {
          const account = await resolveAuthenticatedAccount(storage, c, rawArgs, hosted);
          const emailId = typeof rawArgs.email_id === 'string' ? rawArgs.email_id : '';
          if (!emailId) {
            return c.json(jsonRpcResult(id, toolErr('email_id is required')));
          }
          const result = await markEmailReplied(storage, account, emailId);
          return c.json(jsonRpcResult(id, toolOk(result)));
        }

        if (toolName === 'readbell_mute_email') {
          const account = await resolveAuthenticatedAccount(storage, c, rawArgs, hosted);
          const emailId = typeof rawArgs.email_id === 'string' ? rawArgs.email_id : '';
          if (!emailId) {
            return c.json(jsonRpcResult(id, toolErr('email_id is required')));
          }
          const muted = typeof rawArgs.muted === 'boolean' ? rawArgs.muted : true;
          const result = await muteEmail(storage, account, emailId, muted);
          return c.json(jsonRpcResult(id, toolOk(result)));
        }

        return c.json(jsonRpcError(id, -32601, `Unknown tool: ${toolName}`));
      } catch (err) {
        if (err instanceof ServiceError) {
          return c.json(jsonRpcResult(id, toolErr(err.message)));
        }
        if (hosted) {
          console.error('MCP tool execution error:', err);
          return c.json(jsonRpcResult(id, toolErr('Unexpected server error')));
        }
        return c.json(
          jsonRpcResult(
            id,
            toolErr(err instanceof Error ? err.message : 'Tool execution error')
          )
        );
      }
    }

    return c.json(jsonRpcError(id, -32601, `Method not found: ${method}`));
  };

  return { handleGet, handlePost };
}
