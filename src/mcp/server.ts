import type { Context } from 'hono';
import type { StorageAdapter } from '../db/adapter.js';
import type { AccountRecord } from '../types.js';
import {
  addAlertTarget,
  authenticateApiKey,
  getEmailStatus,
  markEmailReplied,
  registerAccount,
  serializeAlertTarget,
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

const TOOL_DEFINITIONS = [
  {
    name: 'readbell_register',
    description:
      'Self-register a new Readbell agent account with zero OAuth or password and immediately receive an api_key (rb_live_...).',
    inputSchema: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          description: 'Optional label for this agent or harness (e.g., "instinct", "grokbot").',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_wrap_email',
    description:
      'Inject a 1x1 tracking pixel and optional click-tracked redirect links into outgoing HTML or plain-text email without storing message content. Send the returned tracked_html via Gmail, Yahoo, Proton, Outlook, Composio (with is_html: true), or SMTP.',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        html: { type: 'string', description: 'HTML body to instrument.' },
        text: { type: 'string', description: 'Plain-text body (auto-converted to clean HTML if html is omitted).' },
        recipient_hint: { type: 'string', description: 'Recipient email or label for alert summaries.' },
        subject: { type: 'string', description: 'Subject line for alert summaries.' },
        provider_hint: { type: 'string', description: 'Sender hint (gmail, yahoo, proton, composio, smtp).' },
        track_clicks: { type: 'boolean', description: 'Rewrite public http(s) links for click tracking (default true).' },
        unopened_timeout_hours: {
          type: 'integer',
          description: 'Hours before emitting email.unopened_timeout if unopened and unreplied (default 72, 0 disables).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_get_email_status',
    description:
      'Inspect delivery, open counts, click counts, link telemetry, and classified events for a specific email_id.',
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
    description:
      'List recent open, click, hot_interest, reopened_after_silence, and unopened_timeout events (filters out Apple MPP / bots / self-opens when human_only is true).',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        since: { type: 'integer', description: 'Filter events created at or after this Unix epoch ms.' },
        email_id: { type: 'string', description: 'Optional filter for a single tracked email.' },
        human_only: { type: 'boolean', description: 'If true (default), exclude bots, Apple MPP prefetches, and self-opens.' },
        limit: { type: 'integer', description: 'Maximum events to return (1-200, default 50).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_configure_alerts',
    description:
      'Add, list, or delete real-time push alert destinations (webhook, telegram, ntfy, discord, slack).',
    inputSchema: {
      type: 'object',
      properties: {
        api_key: { type: 'string', description: 'Optional if passed in Bearer header or ?token=.' },
        action: { type: 'string', enum: ['add', 'list', 'delete'] },
        channel: { type: 'string', enum: ['webhook', 'telegram', 'ntfy', 'discord', 'slack'] },
        destination: { type: 'string', description: 'URL, ntfy topic, or "<bot_token>:<chat_id>" for Telegram.' },
        secret: { type: 'string', description: 'Optional HMAC-SHA256 signing secret for webhook channel.' },
        human_only: { type: 'boolean', description: 'Suppress bot/Apple MPP/self-open noise (default true).' },
        events: {
          type: 'array',
          items: { type: 'string' },
          description: 'Subscribed event types (default ["*"]).',
        },
        target_id: { type: 'string', description: 'Alert target ID (required when action is "delete").' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'readbell_mark_replied',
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
      hosted ? 'Valid Readbell Authorization: Bearer header required.' : 'Valid Readbell api_key required (pass api_key argument, Authorization: Bearer <key>, or ?token=<key>; call readbell_register first if needed).'
    );
  }
  return account;
}

export function createMcpHandlers(options: {
  storage: StorageAdapter;
  resolveBaseUrl: (c: Context) => string;
  hosted: boolean;
  publicHosted: boolean;
  requireRegistration: (c: Context) => Promise<void>;
  track: (c: Context, account: AccountRecord, input: unknown) => ReturnType<typeof wrapEmail>;
  addAlert: (account: AccountRecord, input: unknown) => ReturnType<typeof addAlertTarget>;
}) {
  const { storage, resolveBaseUrl, hosted, publicHosted, requireRegistration, track, addAlert } = options;

  const tools = hosted ? TOOL_DEFINITIONS.map((tool) => {
    if (tool.name === 'readbell_register') return { ...tool, description: publicHosted ? 'Create a hosted account, subject to signup limits. Keep its account key private.' : 'Create an account with an operator-approved invitation.' };
    if (tool.name === 'readbell_configure_alerts') return { ...tool, description: publicHosted ? 'Manage operator-approved signed webhooks for your account.' : 'List or remove previous configuration; outbound alerts are disabled in this preview.' };
    return tool;
  }) : TOOL_DEFINITIONS;
  const handleGet = (c: Context) => {
    const baseUrl = resolveBaseUrl(c);
    return c.json({
      name: 'readbell',
      version: '0.1.0',
      protocol: 'mcp-streamable-http',
      protocolVersion: '2025-03-26',
      endpoint: `${baseUrl}/mcp`,
      ...(hosted ? { registration: publicHosted ? 'bounded_public' : 'invite_only', outbound_alerts: publicHosted ? 'approved_webhooks_only' : false } : {}),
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

    if (method === 'notifications/initialized') {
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
            version: '0.1.0',
          },
          instructions: publicHosted
            ? 'Readbell hosted: bounded signup, account bearer keys, and operator-approved webhook destinations.'
            : hosted ? 'Hosted preview: registration requires an operator invitation header; outbound alerts are disabled. Use a Readbell account key for tracking tools.'
            : 'Call readbell_register once if you do not already have an api_key, then call readbell_wrap_email before sending emails through Gmail, Yahoo, Proton, Outlook, Composio, or SMTP.',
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
          return c.json(jsonRpcResult(id, toolOk(hosted ? { ...result, instructions: 'Store the account key securely and use Authorization: Bearer in both REST and MCP.' } : result)));
        }

        if (toolName === 'readbell_wrap_email') {
          const account = await resolveAuthenticatedAccount(storage, c, rawArgs, hosted);
          const { api_key: _ignored, ...wrapInput } = rawArgs;
          const result = await track(c, account, wrapInput);
          return c.json(jsonRpcResult(id, toolOk(result)));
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

          if (action === 'add') {
            const { api_key: _ignored, action: _act, ...alertInput } = rawArgs;
            const created = await addAlert(account, alertInput);
            return c.json(jsonRpcResult(id, toolOk(created)));
          }

          return c.json(
            jsonRpcResult(id, toolErr('action must be "add", "list", or "delete"'))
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

        return c.json(jsonRpcError(id, -32601, `Unknown tool: ${toolName}`));
      } catch (err) {
        if (err instanceof ServiceError) {
          return c.json(jsonRpcResult(id, toolErr(err.message)));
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
