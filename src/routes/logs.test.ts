import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'bun:test';
import { eq, getTableColumns } from 'drizzle-orm';
import { type DrizzleD1Database, drizzle } from 'drizzle-orm/d1';
import { migrate } from 'drizzle-orm/d1/migrator';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import app from '../app';
import {
  agents,
  apiErrors,
  apiRequests,
  assistantResponses,
  compaction,
  eventCatalog,
  hookExecutions,
  pluginEvents,
  plugins,
  rawLogAttributes,
  rawLogs,
  sessions,
  skillEvents,
  subagentCompletions,
  toolDecisions,
  toolResults,
  userPrompt,
} from '../db/schema';

const TOKEN = 'test-token';
// 1796742596519 ms = 2026-12-08T15:09:56.519Z
const TIME_UNIX_NANO = '1796742596519000000';
const TIMESTAMP = '2026-12-08T15:09:56.519Z';

type AttrValue = string | number | boolean;

function attr(key: string, value: AttrValue) {
  if (typeof value === 'string') {
    return { key, value: { stringValue: value } };
  }
  if (typeof value === 'boolean') {
    return { key, value: { boolValue: value } };
  }
  if (Number.isInteger(value)) {
    return { key, value: { intValue: value } };
  }
  return { key, value: { doubleValue: value } };
}

function logRecord(attrs: Record<string, AttrValue>) {
  return {
    timeUnixNano: TIME_UNIX_NANO,
    attributes: Object.entries(attrs).map(([key, value]) => attr(key, value)),
  };
}

function eventAttrs(
  eventName: string,
  attrs: Record<string, AttrValue>,
): Record<string, AttrValue> {
  return {
    'event.name': eventName,
    'session.id': 'session-1',
    'user.email': 'user@example.com',
    ...attrs,
  };
}

let mf: Miniflare;
let d1: D1Database;
let db: DrizzleD1Database;

async function postLogs(body: unknown): Promise<Response> {
  return app.request(
    '/v1/logs',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
    {
      claude_code_analytics_db: d1,
      OTEL_BEARER_TOKEN: TOKEN,
    },
  );
}

async function sendRecords(records: Record<string, AttrValue>[]) {
  const res = await postLogs({
    resourceLogs: [
      {
        resource: { attributes: [attr('service.version', '2.1.339')] },
        scopeLogs: [{ logRecords: records.map(logRecord) }],
      },
    ],
  });
  if (res.status !== 200) {
    throw new Error(`POST /v1/logs が ${res.status}: ${await res.text()}`);
  }
}

async function rowsOf(table: SQLiteTable) {
  const rows: Record<string, unknown>[] = await db.select().from(table);
  return rows.map(({ id: _, ...rest }) => rest);
}

beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default {}',
      d1Databases: ['claude_code_analytics_db'],
    }),
  );
  const env = await mf.getBindings<Cloudflare.Env>();
  d1 = env.claude_code_analytics_db;
  db = drizzle(d1);
  await migrate(db, { migrationsFolder: 'drizzle/migrations' });
});

afterAll(async () => {
  await mf.dispose();
});

beforeEach(async () => {
  const { results } = await d1
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
       AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
       AND name <> '__drizzle_migrations'`,
    )
    .all<{ name: string }>();
  await d1.batch([
    d1.prepare('PRAGMA defer_foreign_keys = on'),
    ...results.map(({ name }) => d1.prepare(`DELETE FROM "${name}"`)),
  ]);
});

describe('POST /v1/logs', () => {
  it.each([
    {
      event: 'api_request',
      table: apiRequests,
      attrs: {
        model: 'claude-opus-5-5',
        cost_usd: 0.0123,
        duration_ms: 2300,
        input_tokens: 12,
        output_tokens: 345,
        cache_read_tokens: 6789,
        cache_creation_tokens: 1011,
        query_source: 'repl_main_thread',
        'prompt.id': 'prompt-1',
        speed: 'normal',
        effort: 'high',
        'event.sequence': 4,
        request_id: 'req_011',
      },
      row: {
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        model: 'claude-opus-5-5',
        costUsd: 0.0123,
        durationMs: 2300,
        inputTokens: 12,
        outputTokens: 345,
        cacheReadTokens: 6789,
        cacheCreationTokens: 1011,
        querySource: 'repl_main_thread',
        promptId: 'prompt-1',
        speed: 'normal',
        effort: 'high',
        eventSequence: 4,
        requestId: 'req_011',
      },
    },
    {
      event: 'tool_result',
      table: toolResults,
      attrs: {
        tool_name: 'Bash',
        success: true,
        duration_ms: 120,
        'prompt.id': 'prompt-1',
        tool_use_id: 'toolu_01',
      },
      row: {
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        toolName: 'Bash',
        success: true,
        durationMs: 120,
        promptId: 'prompt-1',
        toolUseId: 'toolu_01',
      },
    },
    {
      event: 'hook_execution_complete',
      table: hookExecutions,
      attrs: {
        hook_event: 'PreToolUse',
        hook_name: 'PreToolUse:Bash',
        num_hooks: 3,
        num_success: 1,
        num_blocking: 1,
        num_non_blocking_error: 1,
        total_duration_ms: 45,
        'prompt.id': 'prompt-1',
      },
      row: {
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        hookEvent: 'PreToolUse',
        hookName: 'PreToolUse:Bash',
        numHooks: 3,
        numSuccess: 1,
        numBlocking: 1,
        numNonBlockingError: 1,
        totalDurationMs: 45,
        promptId: 'prompt-1',
      },
    },
    {
      event: 'tool_decision',
      table: toolDecisions,
      attrs: {
        tool_name: 'Edit',
        decision: 'accept',
        source: 'config',
        'prompt.id': 'prompt-1',
        tool_use_id: 'toolu_02',
      },
      row: {
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        toolName: 'Edit',
        decision: 'accept',
        source: 'config',
        promptId: 'prompt-1',
        toolUseId: 'toolu_02',
      },
    },
    {
      event: 'user_prompt',
      table: userPrompt,
      attrs: {
        'prompt.id': 'prompt-1',
        prompt: '<REDACTED>',
        prompt_length: 42,
        command_name: 'commit',
        command_source: 'builtin',
      },
      row: {
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        promptId: 'prompt-1',
        promptLength: 42,
        commandName: 'commit',
        commandSource: 'builtin',
      },
    },
    {
      event: 'api_error',
      table: apiErrors,
      attrs: {
        model: 'claude-opus-5-5',
        error: 'Overloaded',
        status_code: 529,
        duration_ms: 1200,
        attempt: 2,
        request_id: 'req_012',
        'prompt.id': 'prompt-1',
      },
      row: {
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        model: 'claude-opus-5-5',
        error: 'Overloaded',
        statusCode: 529,
        durationMs: 1200,
        attempt: 2,
        requestId: 'req_012',
        promptId: 'prompt-1',
      },
    },
    {
      event: 'subagent_completed',
      table: subagentCompletions,
      attrs: {
        agent_type: 'Explore',
        'agent.source': 'built-in',
        is_built_in: true,
        is_async: false,
        total_tokens: 5000,
        total_tool_uses: 7,
        duration_ms: 30000,
        model: 'claude-haiku-5-5',
        final_model: 'claude-sonnet-5-5',
        model_swapped: true,
        'prompt.id': 'prompt-1',
      },
      row: {
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        agentType: 'Explore',
        agentSource: 'built-in',
        isBuiltIn: true,
        isAsync: false,
        totalTokens: 5000,
        totalToolUses: 7,
        durationMs: 30000,
        model: 'claude-haiku-5-5',
        finalModel: 'claude-sonnet-5-5',
        modelSwapped: true,
        promptId: 'prompt-1',
      },
    },
    {
      event: 'assistant_response',
      table: assistantResponses,
      attrs: {
        'message.uuid': 'uuid-1',
        response: '静的検査はPASSです。',
        response_length: 120,
        model: 'claude-opus-5-5',
        request_id: 'req_013',
        'prompt.id': 'prompt-1',
        query_source: 'repl_main_thread',
      },
      row: {
        messageUuid: 'uuid-1',
        toolUseId: '',
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        promptId: 'prompt-1',
        agentId: null,
        requestId: 'req_013',
        model: 'claude-opus-5-5',
        querySource: 'repl_main_thread',
        response: '静的検査はPASSです。',
        responseOriginalLength: 120,
      },
    },
  ])(
    '$event の属性が揃っているとき、対応する表に属性を写した1行が入ること',
    async ({ event, table, attrs, row }) => {
      await sendRecords([eventAttrs(event, attrs)]);

      expect(await rowsOf(table)).toEqual([row]);
    },
  );

  it('compactionの数値と真偽値が文字列で届いたとき、数値と真偽値に変換して保存すること', async () => {
    await sendRecords([
      eventAttrs('compaction', {
        trigger: 'auto',
        success: 'true',
        pre_tokens: '150000',
        post_tokens: '20000',
        duration_ms: '8000',
        precompute_reuse: 'hit',
        'prompt.id': 'prompt-1',
      }),
    ]);

    expect(await rowsOf(compaction)).toEqual([
      {
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        trigger: 'auto',
        success: true,
        preTokens: 150000,
        postTokens: 20000,
        durationMs: 8000,
        precomputeReuse: 'hit',
        promptId: 'prompt-1',
      },
    ]);
  });

  it.each([
    {
      event: 'api_request',
      table: apiRequests,
      row: {
        model: '',
        costUsd: 0,
        durationMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        querySource: null,
        promptId: null,
        speed: null,
        effort: null,
        eventSequence: null,
        requestId: null,
      },
    },
    {
      event: 'tool_result',
      table: toolResults,
      row: {
        toolName: '',
        success: false,
        durationMs: 0,
        promptId: '',
        toolUseId: '',
      },
    },
    {
      event: 'hook_execution_complete',
      table: hookExecutions,
      row: {
        hookEvent: '',
        hookName: '',
        numHooks: 0,
        numSuccess: 0,
        numBlocking: 0,
        numNonBlockingError: 0,
        totalDurationMs: 0,
        promptId: '',
      },
    },
    {
      event: 'tool_decision',
      table: toolDecisions,
      row: {
        toolName: '',
        decision: '',
        source: '',
        promptId: '',
        toolUseId: '',
      },
    },
    {
      event: 'compaction',
      table: compaction,
      row: {
        trigger: '',
        success: false,
        preTokens: 0,
        postTokens: 0,
        durationMs: 0,
        precomputeReuse: null,
        promptId: null,
      },
    },
    {
      event: 'user_prompt',
      table: userPrompt,
      row: {
        promptId: null,
        promptLength: null,
        commandName: null,
        commandSource: null,
      },
    },
    {
      event: 'api_error',
      table: apiErrors,
      row: {
        model: '',
        error: null,
        statusCode: null,
        durationMs: null,
        attempt: null,
        requestId: null,
        promptId: null,
      },
    },
    {
      event: 'subagent_completed',
      table: subagentCompletions,
      row: {
        agentType: '',
        agentSource: null,
        isBuiltIn: null,
        isAsync: null,
        totalTokens: null,
        totalToolUses: null,
        durationMs: null,
        model: null,
        finalModel: null,
        modelSwapped: null,
        promptId: null,
      },
    },
    {
      event: 'skill_activated',
      table: skillEvents,
      row: {
        skillName: '',
        invocationTrigger: '',
        skillSource: '',
        pluginId: null,
      },
    },
  ])(
    '$event に固有の属性が1つもないとき、必須列を空文字・0・falseで埋めた1行が入ること',
    async ({ event, table, row }) => {
      await sendRecords([eventAttrs(event, {})]);

      expect(await rowsOf(table)).toEqual([
        { timestamp: TIMESTAMP, sessionId: 'session-1', ...row },
      ]);
    },
  );

  it('プラグインのスキルとプラグインの読み込み・インストールが届いたとき、同じプラグインのIDに紐づけること', async () => {
    const plugin = {
      'plugin.name': 'general-dev-skills',
      'marketplace.name': 'suntory-n-water-marketplace',
    };

    await sendRecords([
      eventAttrs('skill_activated', {
        'skill.name': 'test-driven-design',
        invocation_trigger: 'user',
        'skill.source': 'plugin',
        ...plugin,
      }),
      eventAttrs('plugin_loaded', plugin),
      eventAttrs('plugin_installed', plugin),
    ]);

    const [registered] = await db.select().from(plugins);
    expect(registered).toEqual({
      id: expect.any(Number),
      pluginName: 'general-dev-skills',
      marketplaceName: 'suntory-n-water-marketplace',
    });
    expect(await rowsOf(skillEvents)).toEqual([
      {
        timestamp: TIMESTAMP,
        sessionId: 'session-1',
        skillName: 'test-driven-design',
        invocationTrigger: 'user',
        skillSource: 'plugin',
        pluginId: registered?.id,
      },
    ]);
    expect(await rowsOf(pluginEvents)).toEqual([
      {
        timestamp: TIMESTAMP,
        eventName: 'plugin_loaded',
        sessionId: 'session-1',
        pluginId: registered?.id,
      },
      {
        timestamp: TIMESTAMP,
        eventName: 'plugin_installed',
        sessionId: 'session-1',
        pluginId: registered?.id,
      },
    ]);
  });

  it('plugin.nameのないplugin_loadedとplugin_installedが届いたとき、受信は成功してplugin_eventsに行を入れないこと', async () => {
    await sendRecords([
      eventAttrs('plugin_loaded', {}),
      eventAttrs('plugin_installed', {}),
    ]);

    expect(await rowsOf(pluginEvents)).toEqual([]);
  });

  it('agent_idつきの返答が届いたとき、agentsにそのIDを入れて返答の行から参照すること', async () => {
    await sendRecords([
      eventAttrs('assistant_response', {
        'message.uuid': 'uuid-1',
        response: 'サブエージェントの返答',
        agent_id: 'a3f2c1b4d5e6f7a80',
      }),
    ]);

    expect(await db.select().from(agents)).toEqual([
      {
        agentId: 'a3f2c1b4d5e6f7a80',
        parentAgentId: null,
        workflowRunId: null,
      },
    ]);
    expect(
      await db
        .select({ agentId: assistantResponses.agentId })
        .from(assistantResponses),
    ).toEqual([{ agentId: 'a3f2c1b4d5e6f7a80' }]);
  });

  it.each([
    { label: '本文が<REDACTED>', attrs: { response: '<REDACTED>' } },
    {
      label: 'message.uuidがない',
      attrs: { 'message.uuid': undefined, response: '本文' },
    },
  ])(
    '返答の$label のとき、assistant_responsesに行を入れないこと',
    async ({ attrs }) => {
      const base: Record<string, AttrValue | undefined> = {
        'message.uuid': 'uuid-1',
        model: 'claude-opus-5-5',
        ...attrs,
      };
      const defined = Object.fromEntries(
        Object.entries(base).filter(
          (entry): entry is [string, AttrValue] => entry[1] !== undefined,
        ),
      );

      await sendRecords([eventAttrs('assistant_response', defined)]);

      expect(await rowsOf(assistantResponses)).toEqual([]);
    },
  );

  it('同じ応答の本文とツールのメッセージが同じmessage.uuidで届いたとき、tool_use_idで区別した2行が入ること', async () => {
    await sendRecords([
      eventAttrs('assistant_response', {
        'message.uuid': 'uuid-1',
        response: '静的検査はPASSです。',
      }),
      eventAttrs('assistant_response', {
        'message.uuid': 'uuid-1',
        response: 'テストが通りました',
        tool_use_id: 'toolu_01',
      }),
    ]);

    expect(
      await db
        .select({
          messageUuid: assistantResponses.messageUuid,
          toolUseId: assistantResponses.toolUseId,
          response: assistantResponses.response,
        })
        .from(assistantResponses)
        .orderBy(assistantResponses.toolUseId),
    ).toEqual([
      {
        messageUuid: 'uuid-1',
        toolUseId: '',
        response: '静的検査はPASSです。',
      },
      {
        messageUuid: 'uuid-1',
        toolUseId: 'toolu_01',
        response: 'テストが通りました',
      },
    ]);
  });

  it('同じ返答が2回届いたとき、2回とも受信が成功して行は1つだけ残ること', async () => {
    const reply = eventAttrs('assistant_response', {
      'message.uuid': 'uuid-1',
      response: '本文',
      agent_id: 'a3f2c1b4d5e6f7a80',
    });

    await sendRecords([reply]);
    await sendRecords([reply]);

    expect(
      await db
        .select({ messageUuid: assistantResponses.messageUuid })
        .from(assistantResponses),
    ).toEqual([{ messageUuid: 'uuid-1' }]);
  });

  it('session.idのないイベントが届いたとき、イベントの表とsessionsに行を入れず、raw_logsには残すこと', async () => {
    await sendRecords([
      { 'event.name': 'api_request', model: 'claude-opus-5-5' },
    ]);

    expect(await rowsOf(apiRequests)).toEqual([]);
    expect(await db.select().from(sessions)).toEqual([]);
    expect(await rowsOf(rawLogs)).toHaveLength(1);
  });

  it('未知のイベントが届いたとき、受信は成功してraw_logsとevent_catalogとsessionsにだけ記録すること', async () => {
    await sendRecords([eventAttrs('brand_new_event', { model: 'x' })]);

    expect(await rowsOf(rawLogs)).toHaveLength(1);
    expect(await rowsOf(eventCatalog)).toEqual([
      {
        name: 'brand_new_event',
        firstSeenAt: TIMESTAMP,
        lastSeenAt: TIMESTAMP,
        firstSeenVersion: '2.1.339',
        lastSeenVersion: '2.1.339',
      },
    ]);
    expect(await db.select().from(sessions)).toEqual([
      {
        id: 'session-1',
        userEmail: 'user@example.com',
        appVersion: '2.1.339',
        firstSeenAt: TIMESTAMP,
        lastSeenAt: TIMESTAMP,
        entrypoint: null,
        terminalType: null,
      },
    ]);
  });

  it('ログレコードが届いたとき、レコードの項目と配列を含むすべての属性をraw_logsに残すこと', async () => {
    await postLogs({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                {
                  timeUnixNano: TIME_UNIX_NANO,
                  observedTimeUnixNano: '1796742596520000000',
                  traceId: '60dc822237dc434a9a72e53d175e8ccd',
                  spanId: '3b6bfee7de98c658',
                  flags: 1,
                  body: { stringValue: 'claude_code.api_request' },
                  attributes: [
                    attr('event.name', 'api_request'),
                    attr('input_tokens', 12),
                    {
                      key: 'tags',
                      value: {
                        arrayValue: {
                          values: [{ stringValue: 'a' }, { stringValue: 'b' }],
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    const [log] = await db.select().from(rawLogs);
    expect(log).toEqual({
      id: expect.any(Number),
      timeUnixNano: TIME_UNIX_NANO,
      observedTimeUnixNano: '1796742596520000000',
      traceId: '60dc822237dc434a9a72e53d175e8ccd',
      spanId: '3b6bfee7de98c658',
      flags: 1,
      body: 'claude_code.api_request',
      droppedAttributesCount: null,
    });
    expect(
      await db
        .select({
          key: rawLogAttributes.key,
          idx: rawLogAttributes.idx,
          valueType: rawLogAttributes.valueType,
          value: rawLogAttributes.value,
        })
        .from(rawLogAttributes)
        .where(eq(rawLogAttributes.rawLogId, log?.id ?? -1))
        .orderBy(rawLogAttributes.key, rawLogAttributes.idx),
    ).toEqual([
      {
        key: 'event.name',
        idx: 0,
        valueType: 'stringValue',
        value: 'api_request',
      },
      { key: 'input_tokens', idx: 0, valueType: 'intValue', value: '12' },
      { key: 'tags', idx: 0, valueType: 'arrayValue', value: 'a' },
      { key: 'tags', idx: 1, valueType: 'arrayValue', value: 'b' },
    ]);
  });

  it('1回の受信でD1の引数の上限を超える数の行が届いたとき、すべての行を保存すること', async () => {
    const columnCount = Object.keys(getTableColumns(apiRequests)).length;
    // 1つのINSERTに入れると引数が100個を超える行数
    const count = Math.ceil(100 / columnCount) * 3;

    await sendRecords(
      Array.from({ length: count }, (_, i) =>
        eventAttrs('api_request', { 'event.sequence': i }),
      ),
    );

    expect(await rowsOf(apiRequests)).toHaveLength(count);
  });
});
