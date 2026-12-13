import type { BatchItem } from 'drizzle-orm/batch';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { SQLiteInsertValue, SQLiteTable } from 'drizzle-orm/sqlite-core';
import * as v from 'valibot';
import {
  agents,
  apiErrors,
  apiRequests,
  assistantResponses,
  compaction,
  hookExecutions,
  pluginEvents,
  skillEvents,
  subagentCompletions,
  toolDecisions,
  toolResults,
  userPrompt,
} from '../db/schema';
import { chunkForInsert, runBatch } from './d1';
import type { EVENT } from './otlp';
import type { RawAttribute } from './raw';

// flattenAttributes の値はすべて文字列なので、数値と真偽値はここで変換する
function toNumber(s: string): number | undefined {
  const n = Number(s);
  return Number.isNaN(n) ? undefined : n;
}

function toInt(s: string): number | undefined {
  const n = toNumber(s);
  return n === undefined ? undefined : Math.round(n);
}

const toBool = (s: string) => s === 'true';

// optional の既定値は内側の schema を通るので、文字列で渡す
const text = v.optional(v.string());
const textOr = (fallback: string) => v.optional(v.string(), fallback);
const numOr = (fallback: number) =>
  v.optional(
    v.pipe(
      v.string(),
      v.transform((s) => toNumber(s) ?? fallback),
    ),
    String(fallback),
  );
const int = v.optional(v.pipe(v.string(), v.transform(toInt)));
const intOr = (fallback: number) =>
  v.optional(
    v.pipe(
      v.string(),
      v.transform((s) => toInt(s) ?? fallback),
    ),
    String(fallback),
  );
const bool = v.optional(v.pipe(v.string(), v.transform(toBool)));
const boolOr = (fallback: boolean) =>
  v.optional(v.pipe(v.string(), v.transform(toBool)), String(fallback));

export type FlatAttributes = Record<string, string | undefined>;

// 配列の属性は先頭の要素だけを使い、同じキーが重なったら先のものを使う
export function flatAttributes(attributes: RawAttribute[]): FlatAttributes {
  // キーに __proto__ などが来ても組み込みのプロパティと混ざらないよう、prototype を持たせない
  const flat: FlatAttributes = Object.create(null);
  for (const { key, idx, value } of attributes) {
    if (idx === 0 && value !== null && !Object.hasOwn(flat, key)) {
      flat[key] = value;
    }
  }
  return flat;
}

export type EventContext = {
  timestamp: string;
  sessionId: string;
};

type AttrSchema = v.GenericSchema<FlatAttributes, object>;

type EventDef<T extends SQLiteTable, S extends AttrSchema> = {
  table: T;
  attrs: S;
  // null を返すと行を作らない
  toRow: (
    a: v.InferOutput<S>,
    ctx: EventContext,
    pluginId: number | null,
  ) => SQLiteInsertValue<T> | null;
  // plugin.name から plugins の ID を引いて toRow に渡す
  resolvesPlugin?: true;
  // 既定の insert の代わりに、1 回の batch で順に実行する文を返す
  statements?: (
    db: DrizzleD1Database,
    rows: SQLiteInsertValue<T>[],
  ) => BatchItem<'sqlite'>[];
};

export type EventSink = {
  add: (
    attributes: FlatAttributes,
    ctx: EventContext,
    pluginId: number | null,
  ) => void;
  writes: (db: DrizzleD1Database) => PromiseLike<unknown>[];
};

export type EventHandler = {
  resolvesPlugin: boolean;
  createSink: () => EventSink;
};

function defineEvent<T extends SQLiteTable, S extends AttrSchema>(
  def: EventDef<T, S>,
): EventHandler {
  return {
    resolvesPlugin: def.resolvesPlugin ?? false,
    createSink: () => {
      const rows: SQLiteInsertValue<T>[] = [];
      return {
        add: (attributes, ctx, pluginId) => {
          const row = def.toRow(v.parse(def.attrs, attributes), ctx, pluginId);
          if (row) {
            rows.push(row);
          }
        },
        writes: (db) => {
          if (def.statements) {
            return [runBatch(db, def.statements(db, rows))];
          }
          return chunkForInsert(def.table, rows).map((chunk) =>
            db.insert(def.table).values(chunk),
          );
        },
      };
    },
  };
}

const pluginEvent = defineEvent({
  table: pluginEvents,
  attrs: v.object({ 'event.name': v.string() }),
  resolvesPlugin: true,
  toRow: (a, ctx, pluginId) =>
    pluginId === null ? null : { ...ctx, eventName: a['event.name'], pluginId },
});

// OTEL_LOG_ASSISTANT_RESPONSES(未設定なら OTEL_LOG_USER_PROMPTS)が無効のとき、本文はこの文字列で届く
const REDACTED = '<REDACTED>';

type EventName = (typeof EVENT)[keyof typeof EVENT];

export const EVENTS = {
  skill_activated: defineEvent({
    table: skillEvents,
    attrs: v.object({
      'skill.name': textOr(''),
      invocation_trigger: textOr(''),
      'skill.source': textOr(''),
    }),
    resolvesPlugin: true,
    toRow: (a, ctx, pluginId) => ({
      ...ctx,
      skillName: a['skill.name'],
      invocationTrigger: a.invocation_trigger,
      skillSource: a['skill.source'],
      pluginId,
    }),
  }),
  plugin_loaded: pluginEvent,
  plugin_installed: pluginEvent,
  api_request: defineEvent({
    table: apiRequests,
    attrs: v.object({
      model: textOr(''),
      cost_usd: numOr(0),
      duration_ms: intOr(0),
      input_tokens: intOr(0),
      output_tokens: intOr(0),
      cache_read_tokens: intOr(0),
      cache_creation_tokens: intOr(0),
      query_source: text,
      'prompt.id': text,
      speed: text,
      effort: text,
      'event.sequence': int,
      request_id: text,
    }),
    toRow: (a, ctx) => ({
      ...ctx,
      model: a.model,
      costUsd: a.cost_usd,
      durationMs: a.duration_ms,
      inputTokens: a.input_tokens,
      outputTokens: a.output_tokens,
      cacheReadTokens: a.cache_read_tokens,
      cacheCreationTokens: a.cache_creation_tokens,
      querySource: a.query_source,
      promptId: a['prompt.id'],
      speed: a.speed,
      effort: a.effort,
      eventSequence: a['event.sequence'],
      requestId: a.request_id,
    }),
  }),
  tool_result: defineEvent({
    table: toolResults,
    attrs: v.object({
      tool_name: textOr(''),
      success: boolOr(false),
      duration_ms: intOr(0),
      'prompt.id': textOr(''),
      tool_use_id: textOr(''),
    }),
    toRow: (a, ctx) => ({
      ...ctx,
      toolName: a.tool_name,
      success: a.success,
      durationMs: a.duration_ms,
      promptId: a['prompt.id'],
      toolUseId: a.tool_use_id,
    }),
  }),
  hook_execution_complete: defineEvent({
    table: hookExecutions,
    attrs: v.object({
      hook_event: textOr(''),
      hook_name: textOr(''),
      num_hooks: intOr(0),
      num_success: intOr(0),
      num_blocking: intOr(0),
      num_non_blocking_error: intOr(0),
      total_duration_ms: intOr(0),
      'prompt.id': textOr(''),
    }),
    toRow: (a, ctx) => ({
      ...ctx,
      hookEvent: a.hook_event,
      hookName: a.hook_name,
      numHooks: a.num_hooks,
      numSuccess: a.num_success,
      numBlocking: a.num_blocking,
      numNonBlockingError: a.num_non_blocking_error,
      totalDurationMs: a.total_duration_ms,
      promptId: a['prompt.id'],
    }),
  }),
  tool_decision: defineEvent({
    table: toolDecisions,
    attrs: v.object({
      tool_name: textOr(''),
      decision: textOr(''),
      source: textOr(''),
      'prompt.id': textOr(''),
      tool_use_id: textOr(''),
    }),
    toRow: (a, ctx) => ({
      ...ctx,
      toolName: a.tool_name,
      decision: a.decision,
      source: a.source,
      promptId: a['prompt.id'],
      toolUseId: a.tool_use_id,
    }),
  }),
  compaction: defineEvent({
    table: compaction,
    attrs: v.object({
      trigger: textOr(''),
      success: boolOr(false),
      pre_tokens: intOr(0),
      post_tokens: intOr(0),
      duration_ms: intOr(0),
      precompute_reuse: text,
      'prompt.id': text,
    }),
    toRow: (a, ctx) => ({
      ...ctx,
      trigger: a.trigger,
      success: a.success,
      preTokens: a.pre_tokens,
      postTokens: a.post_tokens,
      durationMs: a.duration_ms,
      precomputeReuse: a.precompute_reuse,
      promptId: a['prompt.id'],
    }),
  }),
  // prompt 本文は <REDACTED> で届くため保存しない
  user_prompt: defineEvent({
    table: userPrompt,
    attrs: v.object({
      'prompt.id': text,
      prompt_length: int,
      command_name: text,
      command_source: text,
    }),
    toRow: (a, ctx) => ({
      ...ctx,
      promptId: a['prompt.id'],
      promptLength: a.prompt_length,
      commandName: a.command_name,
      commandSource: a.command_source,
    }),
  }),
  api_error: defineEvent({
    table: apiErrors,
    attrs: v.object({
      model: textOr(''),
      error: text,
      status_code: int,
      duration_ms: int,
      attempt: int,
      request_id: text,
      'prompt.id': text,
    }),
    toRow: (a, ctx) => ({
      ...ctx,
      model: a.model,
      error: a.error,
      statusCode: a.status_code,
      durationMs: a.duration_ms,
      attempt: a.attempt,
      requestId: a.request_id,
      promptId: a['prompt.id'],
    }),
  }),
  subagent_completed: defineEvent({
    table: subagentCompletions,
    attrs: v.object({
      agent_type: textOr(''),
      'agent.source': text,
      is_built_in: bool,
      is_async: bool,
      total_tokens: int,
      total_tool_uses: int,
      duration_ms: int,
      model: text,
      final_model: text,
      model_swapped: bool,
      'prompt.id': text,
    }),
    toRow: (a, ctx) => ({
      ...ctx,
      agentType: a.agent_type,
      agentSource: a['agent.source'],
      isBuiltIn: a.is_built_in,
      isAsync: a.is_async,
      totalTokens: a.total_tokens,
      totalToolUses: a.total_tool_uses,
      durationMs: a.duration_ms,
      model: a.model,
      finalModel: a.final_model,
      modelSwapped: a.model_swapped,
      promptId: a['prompt.id'],
    }),
  }),
  assistant_response: defineEvent({
    table: assistantResponses,
    attrs: v.object({
      'message.uuid': text,
      tool_use_id: textOr(''),
      'prompt.id': text,
      agent_id: text,
      request_id: text,
      model: textOr(''),
      query_source: text,
      response: textOr(''),
      response_length: int,
    }),
    toRow: (a, ctx) => {
      const messageUuid = a['message.uuid'];
      if (!messageUuid || a.response === REDACTED) {
        return null;
      }
      return {
        ...ctx,
        messageUuid,
        toolUseId: a.tool_use_id,
        promptId: a['prompt.id'],
        agentId: a.agent_id,
        requestId: a.request_id,
        model: a.model,
        querySource: a.query_source,
        response: a.response,
        responseOriginalLength: a.response_length ?? a.response.length,
      };
    },
    // agents を先に入れないと外部キー違反になるため、同じ batch で順に実行する
    statements: (db, rows) => {
      const agentRows = [...new Set(rows.flatMap((r) => r.agentId ?? []))].map(
        (agentId) => ({ agentId }),
      );
      return [
        ...chunkForInsert(agents, agentRows).map((chunk) =>
          db.insert(agents).values(chunk).onConflictDoNothing(),
        ),
        ...chunkForInsert(assistantResponses, rows).map((chunk) =>
          db.insert(assistantResponses).values(chunk).onConflictDoNothing(),
        ),
      ];
    },
  }),
} satisfies Record<EventName, EventHandler>;

export function findEvent(name: string | undefined): EventHandler | undefined {
  return name !== undefined && Object.hasOwn(EVENTS, name)
    ? EVENTS[name as EventName]
    : undefined;
}
