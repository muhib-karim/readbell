import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { SqliteAdapter } from '../src/db/sqlite.js';

describe('Readbell Streamable HTTP MCP Server', () => {
  let storage: SqliteAdapter;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    storage = new SqliteAdapter(':memory:');
    app = createApp({
      storage,
      baseUrl: 'https://readbell.example.dev',
      allowLocalWebhooks: false,
      fetcher: async () => new Response('ok', { status: 200 }),
    });
  });

  afterEach(() => {
    storage.close();
  });

  async function mcpCall(
    body: unknown,
    options?: { bearer?: string; queryToken?: string }
  ) {
    const path = options?.queryToken
      ? `/mcp?token=${encodeURIComponent(options.queryToken)}`
      : '/mcp';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (options?.bearer) {
      headers['Authorization'] = `Bearer ${options.bearer}`;
    }
    const res = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return { res, json: (await res.json()) as Record<string, any> };
  }

  it('exposes GET /mcp metadata, initialize, and 8 tools/list', async () => {
    const meta = await app.request('/mcp');
    expect(meta.status).toBe(200);
    expect(await meta.json()).toMatchObject({
      name: 'readbell',
      version: '0.2.2',
      protocol: 'mcp-streamable-http',
    });

    const init = await mcpCall({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    });
    expect(init.json.result.serverInfo).toEqual({ name: 'readbell', version: '0.2.2' });

    const listed = await mcpCall({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    });
    const toolNames = listed.json.result.tools.map((t: { name: string }) => t.name);
    expect(toolNames).toEqual([
      'readbell_register',
      'readbell_wrap_email',
      'readbell_list_emails',
      'readbell_get_email_status',
      'readbell_list_events',
      'readbell_configure_alerts',
      'readbell_mark_replied',
      'readbell_mute_email',
    ]);

    const annotations = Object.fromEntries(
      listed.json.result.tools.map((tool: { name: string; annotations: unknown }) => [tool.name, tool.annotations])
    );
    expect(annotations).toEqual({
      readbell_register: { readOnlyHint: false, destructiveHint: false },
      readbell_wrap_email: { readOnlyHint: false, destructiveHint: false },
      readbell_list_emails: { readOnlyHint: true },
      readbell_get_email_status: { readOnlyHint: true },
      readbell_list_events: { readOnlyHint: true },
      readbell_configure_alerts: { readOnlyHint: false, destructiveHint: true },
      readbell_mark_replied: { readOnlyHint: false, destructiveHint: true },
      readbell_mute_email: { readOnlyHint: false, destructiveHint: false },
    });

    // GET /mcp requesting text/event-stream returns 405; arbitrary notifications/* return 202
    const sseReq = await app.request('/mcp', { headers: { Accept: 'text/event-stream' } });
    expect(sseReq.status).toBe(405);
    const notifRes = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: {} }),
    });
    expect(notifRes.status).toBe(202);
  });

  it('supports zero-auth register and all authenticated tool auth modes, pixel modes, test alert, and mute', async () => {
    // 1. Register without any auth
    const reg = await mcpCall({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'readbell_register',
        arguments: { label: 'claude-desktop' },
      },
    });
    const apiKey = reg.json.result.structuredContent.api_key as string;
    expect(apiKey).toMatch(/^rb_live_[0-9a-f]{32}$/);

    // 2. Wrap email using api_key in arguments (default clean mode -> /a/<id>.png)
    const wrapArg = await mcpCall({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'readbell_wrap_email',
        arguments: {
          api_key: apiKey,
          html: '<p>Hi <a href="https://example.com/demo">demo</a></p>',
          subject: 'Demo link',
          provider_hint: 'yahoo',
        },
      },
    });
    const emailId = wrapArg.json.result.structuredContent.email_id as string;
    expect(wrapArg.json.result.structuredContent.pixel_mode).toBe('clean');
    expect(wrapArg.json.result.structuredContent.tracked_html).toContain(
      `/a/${emailId}.png`
    );

    // 2b. Signature badge mode
    const wrapBadge = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 110,
        method: 'tools/call',
        params: {
          name: 'readbell_wrap_email',
          arguments: {
            text: 'Spark client friendly',
            pixel_mode: 'signature_badge',
            badge_text: 'Read receipt by Acme',
          },
        },
      },
      { bearer: apiKey }
    );
    const badgeId = wrapBadge.json.result.structuredContent.email_id as string;
    expect(wrapBadge.json.result.structuredContent.tracked_html).toContain(
      `/a/b_${badgeId}.png`
    );

    // 3. Get email status via Bearer header
    const statusBearer = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'readbell_get_email_status',
          arguments: { email_id: emailId },
        },
      },
      { bearer: apiKey }
    );
    expect(statusBearer.json.result.structuredContent.email_id).toBe(emailId);
    expect(statusBearer.json.result.structuredContent.engagement_state).toBe('no_signal_yet');

    // 4. Configure alerts (add -> list -> test -> delete) via ?token=
    const addAlert = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: {
          name: 'readbell_configure_alerts',
          arguments: {
            action: 'add',
            channel: 'webhook',
            destination: 'https://hooks.example.com/readbell',
            secret: 'super_secret',
          },
        },
      },
      { queryToken: apiKey }
    );
    const targetId = addAlert.json.result.structuredContent.target_id as string;
    expect(addAlert.json.result.structuredContent.has_secret).toBe(true);

    const listAlerts = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 14,
        method: 'tools/call',
        params: {
          name: 'readbell_configure_alerts',
          arguments: { action: 'list' },
        },
      },
      { queryToken: apiKey }
    );
    expect(listAlerts.json.result.structuredContent.targets).toHaveLength(1);

    const testAlert = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 140,
        method: 'tools/call',
        params: {
          name: 'readbell_configure_alerts',
          arguments: { action: 'test', target_id: targetId },
        },
      },
      { queryToken: apiKey }
    );
    expect(testAlert.json.result.structuredContent.ok).toBe(true);

    const delAlert = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 15,
        method: 'tools/call',
        params: {
          name: 'readbell_configure_alerts',
          arguments: { action: 'delete', target_id: targetId },
        },
      },
      { queryToken: apiKey }
    );
    expect(delAlert.json.result.structuredContent.deleted).toBe(true);

    // 5. Mute email, mark replied, and list events
    const muted = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 155,
        method: 'tools/call',
        params: {
          name: 'readbell_mute_email',
          arguments: { email_id: emailId, muted: true },
        },
      },
      { bearer: apiKey }
    );
    expect(muted.json.result.structuredContent).toEqual({
      email_id: emailId,
      muted: true,
    });

    const replied = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 16,
        method: 'tools/call',
        params: {
          name: 'readbell_mark_replied',
          arguments: { email_id: emailId },
        },
      },
      { bearer: apiKey }
    );
    expect(replied.json.result.structuredContent.unopened_timeout_cancelled).toBe(
      true
    );

    const events = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 17,
        method: 'tools/call',
        params: {
          name: 'readbell_list_events',
          arguments: { human_only: false },
        },
      },
      { bearer: apiKey }
    );
    expect(events.json.result.structuredContent.count).toBe(0);
  });

  it('returns standard JSON-RPC error codes for bad JSON, unknown methods, and unknown tools', async () => {
    const badJsonRes = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    expect(badJsonRes.status).toBe(400);
    expect(((await badJsonRes.json()) as any).error.code).toBe(-32700);

    const unknownMethod = await mcpCall({
      jsonrpc: '2.0',
      id: 99,
      method: 'resources/read',
    });
    expect(unknownMethod.json.error.code).toBe(-32601);

    const unknownTool = await mcpCall({
      jsonrpc: '2.0',
      id: 100,
      method: 'tools/call',
      params: { name: 'nonexistent_tool', arguments: {} },
    });
    expect(unknownTool.json.error.code).toBe(-32601);
  });
});
