import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import {
  type InsertApiError,
  type InsertApiRequest,
  type InsertAssistantResponse,
  type InsertCompaction,
  type InsertHookExecution,
  type InsertPluginEvent,
  type InsertSkillEvent,
  type InsertSubagentCompletion,
  type InsertToolDecision,
  type InsertToolResult,
  type InsertUserPrompt,
  agents,
  apiErrors,
  apiRequests,
  assistantResponses,
  compaction,
  eventCatalog,
  hookExecutions,
  pluginEvents,
  skillEvents,
  subagentCompletions,
  toolDecisions,
  toolResults,
  userPrompt,
} from '../db/schema';
import { toAssistantResponseRow } from '../lib/assistant-response';
import { chunkForInsert, runBatch } from '../lib/d1';
import { factory } from '../lib/factory';
import {
  type CatalogEntry,
  catalogMapToRows,
  recordCatalogObservation,
} from '../lib/catalog';
import { pluginIdFromAttrs, resolvePluginIds } from '../lib/plugin';
import {
  type RawLogRecord,
  flattenAttributes,
  nowUnixNano,
  rawLogStatements,
} from '../lib/raw';
import {
  type SessionRows,
  observeSession,
  upsertSessionStatements,
} from '../lib/session';
import {
  ATTR,
  EVENT,
  OtlpLogsPayloadSchema,
  extractAttrBool,
  extractAttrDouble,
  extractAttrInt,
  extractAttrString,
  nanoToIso,
} from '../lib/otlp';

const PLUGIN_EVENTS = new Set<string>([
  EVENT.SKILL_ACTIVATED,
  EVENT.PLUGIN_LOADED,
  EVENT.PLUGIN_INSTALLED,
]);

const handler = factory.defineHandler({ json: OtlpLogsPayloadSchema })(
  async (c, { json: payload }) => {
    const db = drizzle(c.env.claude_code_analytics_db);
    const pluginIds = await resolvePluginIds(
      db,
      (payload.resourceLogs ?? [])
        .flatMap((r) => r.scopeLogs ?? [])
        .flatMap((s) => s.logRecords ?? [])
        .map((record) => record.attributes)
        .filter(
          (attrs) =>
            extractAttrString(attrs, ATTR.SESSION_ID) &&
            PLUGIN_EVENTS.has(extractAttrString(attrs, ATTR.EVENT_NAME, '')),
        ),
    );
    const sessionRows: SessionRows = new Map();

    const rawLogRecords: RawLogRecord[] = [];
    const skillRows: InsertSkillEvent[] = [];
    const toolDecisionRows: InsertToolDecision[] = [];
    const pluginEventRows: InsertPluginEvent[] = [];
    const apiRequestRows: InsertApiRequest[] = [];
    const toolResultRows: InsertToolResult[] = [];
    const hookExecutionRows: InsertHookExecution[] = [];
    const compactionRows: InsertCompaction[] = [];
    const userPromptRows: InsertUserPrompt[] = [];
    const apiErrorRows: InsertApiError[] = [];
    const subagentCompletionRows: InsertSubagentCompletion[] = [];
    const assistantResponseRows: InsertAssistantResponse[] = [];
    const catalogMap = new Map<string, CatalogEntry>();

    for (const resourceLog of payload.resourceLogs ?? []) {
      const appVersion = extractAttrString(
        resourceLog.resource?.attributes,
        ATTR.SERVICE_VERSION,
        '',
      );
      for (const scopeLog of resourceLog.scopeLogs ?? []) {
        for (const record of scopeLog.logRecords ?? []) {
          const attrs = record.attributes;
          const eventName = extractAttrString(attrs, ATTR.EVENT_NAME);
          const timestamp = nanoToIso(record.timeUnixNano);
          const userEmail = extractAttrString(attrs, ATTR.USER_EMAIL, '');
          const sessionId = extractAttrString(attrs, ATTR.SESSION_ID, '');

          rawLogRecords.push({
            log: {
              timeUnixNano: record.timeUnixNano ?? nowUnixNano(),
              observedTimeUnixNano: record.observedTimeUnixNano,
              traceId: record.traceId,
              spanId: record.spanId,
              flags: record.flags,
              body: record.body?.stringValue,
              droppedAttributesCount: record.droppedAttributesCount,
            },
            attributes: flattenAttributes(attrs),
          });

          recordCatalogObservation(catalogMap, {
            name: eventName,
            timestamp,
            version: appVersion,
          });

          if (!sessionId) {
            continue;
          }

          observeSession(sessionRows, {
            sessionId,
            userEmail,
            appVersion,
            timestamp,
            entrypoint: extractAttrString(attrs, ATTR.APP_ENTRYPOINT),
            terminalType: extractAttrString(attrs, ATTR.TERMINAL_TYPE),
          });

          if (eventName === EVENT.SKILL_ACTIVATED) {
            const pluginId = pluginIdFromAttrs(pluginIds, attrs);
            skillRows.push({
              timestamp,
              sessionId,
              skillName: extractAttrString(attrs, ATTR.SKILL_NAME, ''),
              invocationTrigger: extractAttrString(
                attrs,
                ATTR.INVOCATION_TRIGGER,
                '',
              ),
              skillSource: extractAttrString(attrs, ATTR.SKILL_SOURCE, ''),
              pluginId,
            });
            continue;
          }

          if (
            eventName === EVENT.PLUGIN_LOADED ||
            eventName === EVENT.PLUGIN_INSTALLED
          ) {
            const pluginId = pluginIdFromAttrs(pluginIds, attrs);
            if (pluginId === null) {
              continue;
            }
            pluginEventRows.push({
              timestamp,
              eventName,
              sessionId,
              pluginId,
            });
            continue;
          }

          if (eventName === EVENT.API_REQUEST) {
            apiRequestRows.push({
              timestamp,
              sessionId,
              model: extractAttrString(attrs, ATTR.MODEL, ''),
              costUsd: extractAttrDouble(attrs, ATTR.COST_USD, 0),
              durationMs: extractAttrInt(attrs, ATTR.DURATION_MS, 0),
              inputTokens: extractAttrInt(attrs, ATTR.INPUT_TOKENS, 0),
              outputTokens: extractAttrInt(attrs, ATTR.OUTPUT_TOKENS, 0),
              cacheReadTokens: extractAttrInt(attrs, ATTR.CACHE_READ_TOKENS, 0),
              cacheCreationTokens: extractAttrInt(
                attrs,
                ATTR.CACHE_CREATION_TOKENS,
                0,
              ),
              querySource: extractAttrString(attrs, ATTR.QUERY_SOURCE),
              promptId: extractAttrString(attrs, ATTR.PROMPT_ID),
              speed: extractAttrString(attrs, ATTR.SPEED),
              effort: extractAttrString(attrs, ATTR.EFFORT),
              eventSequence: extractAttrInt(attrs, ATTR.EVENT_SEQUENCE),
              requestId: extractAttrString(attrs, ATTR.REQUEST_ID),
            });
            continue;
          }

          if (eventName === EVENT.TOOL_RESULT) {
            toolResultRows.push({
              timestamp,
              sessionId,
              toolName: extractAttrString(attrs, ATTR.TOOL_NAME, ''),
              success: extractAttrBool(attrs, ATTR.SUCCESS, false),
              durationMs: extractAttrInt(attrs, ATTR.DURATION_MS, 0),
              promptId: extractAttrString(attrs, ATTR.PROMPT_ID, ''),
              toolUseId: extractAttrString(attrs, ATTR.TOOL_USE_ID, ''),
            });
            continue;
          }

          if (eventName === EVENT.HOOK_EXECUTION_COMPLETE) {
            hookExecutionRows.push({
              timestamp,
              sessionId,
              hookEvent: extractAttrString(attrs, ATTR.HOOK_EVENT, ''),
              hookName: extractAttrString(attrs, ATTR.HOOK_NAME, ''),
              numHooks: extractAttrInt(attrs, ATTR.NUM_HOOKS, 0),
              numSuccess: extractAttrInt(attrs, ATTR.NUM_SUCCESS, 0),
              numBlocking: extractAttrInt(attrs, ATTR.NUM_BLOCKING, 0),
              numNonBlockingError: extractAttrInt(
                attrs,
                ATTR.NUM_NON_BLOCKING_ERROR,
                0,
              ),
              totalDurationMs: extractAttrInt(attrs, ATTR.TOTAL_DURATION_MS, 0),
              promptId: extractAttrString(attrs, ATTR.PROMPT_ID, ''),
            });
            continue;
          }

          if (eventName === EVENT.TOOL_DECISION) {
            toolDecisionRows.push({
              timestamp,
              sessionId,
              toolName: extractAttrString(attrs, ATTR.TOOL_NAME, ''),
              decision: extractAttrString(attrs, ATTR.DECISION, ''),
              source: extractAttrString(attrs, ATTR.SOURCE, ''),
              promptId: extractAttrString(attrs, ATTR.PROMPT_ID, ''),
              toolUseId: extractAttrString(attrs, ATTR.TOOL_USE_ID, ''),
            });
            continue;
          }

          if (eventName === EVENT.COMPACTION) {
            // duration_ms / pre_tokens / post_tokens / success は stringValue で届く
            compactionRows.push({
              timestamp,
              sessionId,
              trigger: extractAttrString(attrs, ATTR.TRIGGER, ''),
              success: extractAttrBool(attrs, ATTR.SUCCESS, false),
              preTokens: extractAttrInt(attrs, ATTR.PRE_TOKENS, 0),
              postTokens: extractAttrInt(attrs, ATTR.POST_TOKENS, 0),
              durationMs: extractAttrInt(attrs, ATTR.DURATION_MS, 0),
              precomputeReuse: extractAttrString(attrs, ATTR.PRECOMPUTE_REUSE),
              promptId: extractAttrString(attrs, ATTR.PROMPT_ID),
            });
            continue;
          }

          if (eventName === EVENT.USER_PROMPT) {
            // prompt 本文は <REDACTED> で届くため保存しない
            userPromptRows.push({
              timestamp,
              sessionId,
              promptId: extractAttrString(attrs, ATTR.PROMPT_ID),
              promptLength: extractAttrInt(attrs, ATTR.PROMPT_LENGTH),
              commandName: extractAttrString(attrs, ATTR.COMMAND_NAME),
              commandSource: extractAttrString(attrs, ATTR.COMMAND_SOURCE),
            });
            continue;
          }

          if (eventName === EVENT.API_ERROR) {
            apiErrorRows.push({
              timestamp,
              sessionId,
              model: extractAttrString(attrs, ATTR.MODEL, ''),
              error: extractAttrString(attrs, ATTR.ERROR),
              statusCode: extractAttrInt(attrs, ATTR.STATUS_CODE),
              durationMs: extractAttrInt(attrs, ATTR.DURATION_MS),
              attempt: extractAttrInt(attrs, ATTR.ATTEMPT),
              requestId: extractAttrString(attrs, ATTR.REQUEST_ID),
              promptId: extractAttrString(attrs, ATTR.PROMPT_ID),
            });
            continue;
          }

          if (eventName === EVENT.SUBAGENT_COMPLETED) {
            subagentCompletionRows.push({
              timestamp,
              sessionId,
              agentType: extractAttrString(attrs, ATTR.AGENT_TYPE, ''),
              agentSource: extractAttrString(attrs, ATTR.AGENT_SOURCE),
              isBuiltIn: extractAttrBool(attrs, ATTR.IS_BUILT_IN),
              isAsync: extractAttrBool(attrs, ATTR.IS_ASYNC),
              totalTokens: extractAttrInt(attrs, ATTR.TOTAL_TOKENS),
              totalToolUses: extractAttrInt(attrs, ATTR.TOTAL_TOOL_USES),
              durationMs: extractAttrInt(attrs, ATTR.DURATION_MS),
              model: extractAttrString(attrs, ATTR.MODEL),
              finalModel: extractAttrString(attrs, ATTR.FINAL_MODEL),
              modelSwapped: extractAttrBool(attrs, ATTR.MODEL_SWAPPED),
              promptId: extractAttrString(attrs, ATTR.PROMPT_ID),
            });
            continue;
          }

          if (eventName === EVENT.ASSISTANT_RESPONSE) {
            const row = toAssistantResponseRow(attrs, { timestamp, sessionId });
            if (row) {
              assistantResponseRows.push(row);
            }
          }
        }
      }
    }

    const catalogRows = catalogMapToRows(catalogMap);
    const responseAgents = [
      ...new Set(assistantResponseRows.flatMap((r) => r.agentId ?? [])),
    ].map((agentId) => ({ agentId }));

    await runBatch(db, upsertSessionStatements(db, sessionRows));
    await Promise.all([
      runBatch(db, rawLogStatements(db, rawLogRecords)),
      ...chunkForInsert(skillEvents, skillRows).map((rows) =>
        db.insert(skillEvents).values(rows),
      ),
      ...chunkForInsert(pluginEvents, pluginEventRows).map((rows) =>
        db.insert(pluginEvents).values(rows),
      ),
      ...chunkForInsert(apiRequests, apiRequestRows).map((rows) =>
        db.insert(apiRequests).values(rows),
      ),
      ...chunkForInsert(toolResults, toolResultRows).map((rows) =>
        db.insert(toolResults).values(rows),
      ),
      ...chunkForInsert(hookExecutions, hookExecutionRows).map((rows) =>
        db.insert(hookExecutions).values(rows),
      ),
      ...chunkForInsert(toolDecisions, toolDecisionRows).map((rows) =>
        db.insert(toolDecisions).values(rows),
      ),
      ...chunkForInsert(compaction, compactionRows).map((rows) =>
        db.insert(compaction).values(rows),
      ),
      ...chunkForInsert(userPrompt, userPromptRows).map((rows) =>
        db.insert(userPrompt).values(rows),
      ),
      ...chunkForInsert(apiErrors, apiErrorRows).map((rows) =>
        db.insert(apiErrors).values(rows),
      ),
      ...chunkForInsert(subagentCompletions, subagentCompletionRows).map(
        (rows) => db.insert(subagentCompletions).values(rows),
      ),
      // agents を先に入れないと外部キー違反になるため、同じ batch で順に実行する
      runBatch(db, [
        ...chunkForInsert(agents, responseAgents).map((rows) =>
          db.insert(agents).values(rows).onConflictDoNothing(),
        ),
        ...chunkForInsert(assistantResponses, assistantResponseRows).map(
          (rows) =>
            db.insert(assistantResponses).values(rows).onConflictDoNothing(),
        ),
      ]),
      ...chunkForInsert(eventCatalog, catalogRows).map((rows) =>
        db
          .insert(eventCatalog)
          .values(rows)
          .onConflictDoUpdate({
            target: eventCatalog.name,
            set: {
              lastSeenAt: sql`CASE WHEN excluded.last_seen_at > ${eventCatalog.lastSeenAt} THEN excluded.last_seen_at ELSE ${eventCatalog.lastSeenAt} END`,
              lastSeenVersion: sql`CASE WHEN excluded.last_seen_at > ${eventCatalog.lastSeenAt} THEN excluded.last_seen_version ELSE ${eventCatalog.lastSeenVersion} END`,
            },
          }),
      ),
    ]);

    return { partialSuccess: {} };
  },
);

export const logsRoute = factory.createApp().post('/', handler);
