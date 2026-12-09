import {
  type AnySQLiteColumn,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const plugins = sqliteTable('plugins', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  pluginName: text('plugin_name').notNull().unique(),
  marketplaceName: text('marketplace_name'),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userEmail: text('user_email').notNull(),
    appVersion: text('app_version').notNull(),
    firstSeenAt: text('first_seen_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
    entrypoint: text('entrypoint'),
    terminalType: text('terminal_type'),
  },
  (t) => [
    index('sessions_user_email_idx').on(t.userEmail),
    index('sessions_last_seen_at_idx').on(t.lastSeenAt),
  ],
);

const rawAttributeColumns = () => ({
  key: text('key').notNull(),
  idx: integer('idx').notNull(),
  valueType: text('value_type'),
  value: text('value'),
});

export const rawLogs = sqliteTable(
  'raw_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timeUnixNano: text('time_unix_nano').notNull(),
    observedTimeUnixNano: text('observed_time_unix_nano'),
    traceId: text('trace_id'),
    spanId: text('span_id'),
    flags: integer('flags'),
    body: text('body'),
    droppedAttributesCount: integer('dropped_attributes_count'),
  },
  (t) => [index('raw_logs_time_unix_nano_idx').on(t.timeUnixNano)],
);

export const rawLogAttributes = sqliteTable(
  'raw_log_attributes',
  {
    rawLogId: integer('raw_log_id')
      .notNull()
      .references(() => rawLogs.id, { onDelete: 'cascade' }),
    ...rawAttributeColumns(),
  },
  (t) => [
    primaryKey({
      columns: [t.rawLogId, t.key, t.idx],
      name: 'raw_log_attributes_pk',
    }),
  ],
);

export const rawMetrics = sqliteTable(
  'raw_metrics',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    metricName: text('metric_name'),
    timeUnixNano: text('time_unix_nano').notNull(),
    startTimeUnixNano: text('start_time_unix_nano'),
    asDouble: real('as_double'),
  },
  (t) => [
    index('raw_metrics_time_unix_nano_idx').on(t.timeUnixNano),
    index('raw_metrics_metric_name_idx').on(t.metricName),
  ],
);

export const rawMetricAttributes = sqliteTable(
  'raw_metric_attributes',
  {
    rawMetricId: integer('raw_metric_id')
      .notNull()
      .references(() => rawMetrics.id, { onDelete: 'cascade' }),
    ...rawAttributeColumns(),
  },
  (t) => [
    primaryKey({
      columns: [t.rawMetricId, t.key, t.idx],
      name: 'raw_metric_attributes_pk',
    }),
  ],
);

export const skillEvents = sqliteTable(
  'skill_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    skillName: text('skill_name').notNull(),
    invocationTrigger: text('invocation_trigger').notNull(),
    skillSource: text('skill_source').notNull(),
    pluginId: integer('plugin_id').references(() => plugins.id),
  },
  (t) => [
    index('skill_events_timestamp_idx').on(t.timestamp),
    index('skill_events_session_time_idx').on(t.sessionId, t.timestamp),
    index('skill_events_skill_name_idx').on(t.skillName),
  ],
);

export const pluginEvents = sqliteTable(
  'plugin_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    eventName: text('event_name').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    pluginId: integer('plugin_id')
      .references(() => plugins.id)
      .notNull(),
  },
  (t) => [
    index('plugin_events_timestamp_idx').on(t.timestamp),
    index('plugin_events_session_time_idx').on(t.sessionId, t.timestamp),
  ],
);

export const usageEvents = sqliteTable(
  'usage_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    startTimeNs: text('start_time_ns').notNull(),
    endTimeNs: text('end_time_ns').notNull(),
    model: text('model').notNull(),
    querySource: text('query_source'),
    agentName: text('agent_name'),
    speed: text('speed'),
    effort: text('effort'),
    skillName: text('skill_name'),
    pluginId: integer('plugin_id').references(() => plugins.id),
  },
  (t) => [
    uniqueIndex('usage_events_dedup_idx').on(
      t.sessionId,
      t.startTimeNs,
      t.endTimeNs,
      t.querySource,
      t.agentName,
      t.skillName,
      t.pluginId,
    ),
    index('usage_events_end_time_idx').on(t.endTimeNs),
    index('usage_events_query_source_agent_idx').on(t.querySource, t.agentName),
  ],
);

export const costAmounts = sqliteTable('cost_amounts', {
  usageEventId: integer('usage_event_id')
    .primaryKey()
    .references(() => usageEvents.id),
  costUsd: real('cost_usd').notNull(),
});

export const tokenAmounts = sqliteTable(
  'token_amounts',
  {
    usageEventId: integer('usage_event_id')
      .notNull()
      .references(() => usageEvents.id),
    tokenType: text('token_type').notNull(),
    tokenCount: integer('token_count').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.usageEventId, t.tokenType],
      name: 'token_amounts_pk',
    }),
  ],
);

export const sessionCounts = sqliteTable(
  'session_counts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    count: integer('count').notNull(),
  },
  (t) => [
    index('session_counts_timestamp_idx').on(t.timestamp),
    index('session_counts_session_time_idx').on(t.sessionId, t.timestamp),
  ],
);

export const apiRequests = sqliteTable(
  'api_requests',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    model: text('model').notNull(),
    costUsd: real('cost_usd').notNull(),
    durationMs: integer('duration_ms').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    cacheReadTokens: integer('cache_read_tokens').notNull(),
    cacheCreationTokens: integer('cache_creation_tokens').notNull(),
    querySource: text('query_source'),
    promptId: text('prompt_id'),
    speed: text('speed'),
    effort: text('effort'),
    eventSequence: integer('event_sequence'),
    requestId: text('request_id'),
  },
  (t) => [
    index('api_requests_timestamp_idx').on(t.timestamp),
    index('api_requests_session_time_idx').on(t.sessionId, t.timestamp),
    index('api_requests_query_source_idx').on(t.querySource),
    index('api_requests_prompt_id_idx').on(t.promptId),
  ],
);

export const compaction = sqliteTable(
  'compaction',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    trigger: text('trigger').notNull(),
    success: integer('success', { mode: 'boolean' }).notNull(),
    preTokens: integer('pre_tokens').notNull(),
    postTokens: integer('post_tokens').notNull(),
    durationMs: integer('duration_ms').notNull(),
    precomputeReuse: text('precompute_reuse'),
    promptId: text('prompt_id'),
  },
  (t) => [
    index('compaction_timestamp_idx').on(t.timestamp),
    index('compaction_session_time_idx').on(t.sessionId, t.timestamp),
  ],
);

export const userPrompt = sqliteTable(
  'user_prompt',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    promptId: text('prompt_id'),
    promptLength: integer('prompt_length'),
    commandName: text('command_name'),
    commandSource: text('command_source'),
  },
  (t) => [
    index('user_prompt_timestamp_idx').on(t.timestamp),
    index('user_prompt_session_time_idx').on(t.sessionId, t.timestamp),
    index('user_prompt_command_name_idx').on(t.commandName),
  ],
);

export const apiErrors = sqliteTable(
  'api_errors',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    model: text('model').notNull(),
    error: text('error'),
    statusCode: integer('status_code'),
    durationMs: integer('duration_ms'),
    attempt: integer('attempt'),
    requestId: text('request_id'),
    promptId: text('prompt_id'),
  },
  (t) => [
    index('api_errors_timestamp_idx').on(t.timestamp),
    index('api_errors_session_time_idx').on(t.sessionId, t.timestamp),
    index('api_errors_status_code_idx').on(t.statusCode),
  ],
);

export const subagentCompletions = sqliteTable(
  'subagent_completions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    agentType: text('agent_type').notNull(),
    agentSource: text('agent_source'),
    isBuiltIn: integer('is_built_in', { mode: 'boolean' }),
    isAsync: integer('is_async', { mode: 'boolean' }),
    totalTokens: integer('total_tokens'),
    totalToolUses: integer('total_tool_uses'),
    durationMs: integer('duration_ms'),
    model: text('model'),
    finalModel: text('final_model'),
    modelSwapped: integer('model_swapped', { mode: 'boolean' }),
    promptId: text('prompt_id'),
  },
  (t) => [
    index('subagent_completions_timestamp_idx').on(t.timestamp),
    index('subagent_completions_session_time_idx').on(t.sessionId, t.timestamp),
    index('subagent_completions_agent_type_idx').on(t.agentType),
  ],
);

export const toolResults = sqliteTable(
  'tool_results',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    toolName: text('tool_name').notNull(),
    success: integer('success', { mode: 'boolean' }).notNull(),
    durationMs: integer('duration_ms').notNull(),
    promptId: text('prompt_id').notNull(),
    toolUseId: text('tool_use_id').notNull(),
  },
  (t) => [
    index('tool_results_timestamp_idx').on(t.timestamp),
    index('tool_results_session_time_idx').on(t.sessionId, t.timestamp),
    index('tool_results_tool_name_idx').on(t.toolName),
  ],
);

export const hookExecutions = sqliteTable(
  'hook_executions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    hookEvent: text('hook_event').notNull(),
    hookName: text('hook_name').notNull(),
    numHooks: integer('num_hooks').notNull(),
    numSuccess: integer('num_success').notNull(),
    numBlocking: integer('num_blocking').notNull(),
    numNonBlockingError: integer('num_non_blocking_error').notNull(),
    totalDurationMs: integer('total_duration_ms').notNull(),
    promptId: text('prompt_id').notNull(),
  },
  (t) => [
    index('hook_executions_timestamp_idx').on(t.timestamp),
    index('hook_executions_session_time_idx').on(t.sessionId, t.timestamp),
  ],
);

export const activeTime = sqliteTable(
  'active_time',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    type: text('type').notNull(),
    durationSec: real('duration_sec').notNull(),
  },
  (t) => [
    index('active_time_timestamp_idx').on(t.timestamp),
    index('active_time_session_time_idx').on(t.sessionId, t.timestamp),
  ],
);

export const eventCatalog = sqliteTable('event_catalog', {
  name: text('name').primaryKey(),
  firstSeenAt: text('first_seen_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
  firstSeenVersion: text('first_seen_version').notNull().default(''),
  lastSeenVersion: text('last_seen_version').notNull().default(''),
});

export const metricCatalog = sqliteTable('metric_catalog', {
  name: text('name').primaryKey(),
  firstSeenAt: text('first_seen_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
  firstSeenVersion: text('first_seen_version').notNull().default(''),
  lastSeenVersion: text('last_seen_version').notNull().default(''),
});

export const toolDecisions = sqliteTable(
  'tool_decisions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    toolName: text('tool_name').notNull(),
    decision: text('decision').notNull(),
    source: text('source').notNull(),
    promptId: text('prompt_id').notNull(),
    toolUseId: text('tool_use_id').notNull(),
  },
  (t) => [
    index('tool_decisions_timestamp_idx').on(t.timestamp),
    index('tool_decisions_session_time_idx').on(t.sessionId, t.timestamp),
    index('tool_decisions_tool_name_idx').on(t.toolName),
    index('tool_decisions_decision_idx').on(t.decision),
  ],
);

export const rawSpans = sqliteTable(
  'raw_spans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    spanName: text('span_name').notNull(),
    traceId: text('trace_id').notNull(),
    spanId: text('span_id').notNull(),
    parentSpanId: text('parent_span_id'),
    kind: integer('kind'),
    flags: integer('flags'),
    timeUnixNano: text('time_unix_nano').notNull(),
    endTimeUnixNano: text('end_time_unix_nano'),
    statusCode: integer('status_code'),
    statusMessage: text('status_message'),
    droppedAttributesCount: integer('dropped_attributes_count'),
    droppedEventsCount: integer('dropped_events_count'),
    droppedLinksCount: integer('dropped_links_count'),
  },
  (t) => [
    index('raw_spans_time_unix_nano_idx').on(t.timeUnixNano),
    index('raw_spans_span_name_idx').on(t.spanName),
  ],
);

export const rawSpanAttributes = sqliteTable(
  'raw_span_attributes',
  {
    rawSpanId: integer('raw_span_id')
      .notNull()
      .references(() => rawSpans.id, { onDelete: 'cascade' }),
    ...rawAttributeColumns(),
  },
  (t) => [
    primaryKey({
      columns: [t.rawSpanId, t.key, t.idx],
      name: 'raw_span_attributes_pk',
    }),
  ],
);

export const rawSpanEvents = sqliteTable(
  'raw_span_events',
  {
    rawSpanId: integer('raw_span_id')
      .notNull()
      .references(() => rawSpans.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    name: text('name').notNull(),
    timeUnixNano: text('time_unix_nano'),
    droppedAttributesCount: integer('dropped_attributes_count'),
  },
  (t) => [
    primaryKey({
      columns: [t.rawSpanId, t.seq],
      name: 'raw_span_events_pk',
    }),
  ],
);

export const rawSpanEventAttributes = sqliteTable(
  'raw_span_event_attributes',
  {
    rawSpanId: integer('raw_span_id').notNull(),
    seq: integer('seq').notNull(),
    ...rawAttributeColumns(),
  },
  (t) => [
    primaryKey({
      columns: [t.rawSpanId, t.seq, t.key, t.idx],
      name: 'raw_span_event_attributes_pk',
    }),
    foreignKey({
      columns: [t.rawSpanId, t.seq],
      foreignColumns: [rawSpanEvents.rawSpanId, rawSpanEvents.seq],
      name: 'raw_span_event_attributes_event_fk',
    }).onDelete('cascade'),
  ],
);

export const rawSpanLinks = sqliteTable(
  'raw_span_links',
  {
    rawSpanId: integer('raw_span_id')
      .notNull()
      .references(() => rawSpans.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    traceId: text('trace_id'),
    spanId: text('span_id'),
    flags: integer('flags'),
    droppedAttributesCount: integer('dropped_attributes_count'),
  },
  (t) => [
    primaryKey({
      columns: [t.rawSpanId, t.seq],
      name: 'raw_span_links_pk',
    }),
  ],
);

export const rawSpanLinkAttributes = sqliteTable(
  'raw_span_link_attributes',
  {
    rawSpanId: integer('raw_span_id').notNull(),
    seq: integer('seq').notNull(),
    ...rawAttributeColumns(),
  },
  (t) => [
    primaryKey({
      columns: [t.rawSpanId, t.seq, t.key, t.idx],
      name: 'raw_span_link_attributes_pk',
    }),
    foreignKey({
      columns: [t.rawSpanId, t.seq],
      foreignColumns: [rawSpanLinks.rawSpanId, rawSpanLinks.seq],
      name: 'raw_span_link_attributes_link_fk',
    }).onDelete('cascade'),
  ],
);

export const spans = sqliteTable(
  'spans',
  {
    traceId: text('trace_id').notNull(),
    spanId: text('span_id').notNull(),
    parentSpanId: text('parent_span_id').notNull().default(''),
    name: text('name').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    startTime: text('start_time').notNull(),
    endTime: text('end_time').notNull(),
    statusCode: integer('status_code').notNull().default(0),
    statusMessage: text('status_message').notNull().default(''),
  },
  (t) => [
    primaryKey({ columns: [t.traceId, t.spanId], name: 'spans_pk' }),
    index('spans_start_time_idx').on(t.startTime),
    index('spans_session_time_idx').on(t.sessionId, t.startTime),
    index('spans_name_time_idx').on(t.name, t.startTime),
  ],
);

const spanKey = () => ({
  traceId: text('trace_id').notNull(),
  spanId: text('span_id').notNull(),
});

export const interactionSpans = sqliteTable(
  'interaction_spans',
  {
    ...spanKey(),
    userPrompt: text('user_prompt').notNull(),
    userPromptLength: integer('user_prompt_length').notNull(),
    interactionSequence: integer('interaction_sequence').notNull(),
    parentSource: text('parent_source'),
    durationMs: integer('duration_ms').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.traceId, t.spanId],
      name: 'interaction_spans_pk',
    }),
    foreignKey({
      columns: [t.traceId, t.spanId],
      foreignColumns: [spans.traceId, spans.spanId],
      name: 'interaction_spans_span_fk',
    }),
  ],
);

export const toolNames = sqliteTable('tool_names', {
  toolName: text('tool_name').primaryKey(),
  toolNameSafe: text('tool_name_safe'),
});

export const workflowRuns = sqliteTable('workflow_runs', {
  workflowRunId: text('workflow_run_id').primaryKey(),
  workflowName: text('workflow_name'),
});

export const agents = sqliteTable('agents', {
  agentId: text('agent_id').primaryKey(),
  parentAgentId: text('parent_agent_id').references(
    (): AnySQLiteColumn => agents.agentId,
  ),
  workflowRunId: text('workflow_run_id').references(
    () => workflowRuns.workflowRunId,
  ),
});

export const llmRequestSpans = sqliteTable(
  'llm_request_spans',
  {
    ...spanKey(),
    model: text('model').notNull(),
    querySourceSafe: text('query_source_safe'),
    agentId: text('agent_id').references(() => agents.agentId),
    speed: text('speed'),
    effort: text('effort'),
    llmRequestContext: text('llm_request_context'),
    durationMs: integer('duration_ms').notNull(),
    ttftMs: integer('ttft_ms'),
    firstContentMs: integer('first_content_ms'),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    cacheReadTokens: integer('cache_read_tokens').notNull(),
    cacheCreationTokens: integer('cache_creation_tokens').notNull(),
    requestId: text('request_id'),
    clientRequestId: text('client_request_id'),
    attempt: integer('attempt').notNull(),
    success: integer('success', { mode: 'boolean' }).notNull(),
    statusCode: integer('status_code'),
    error: text('error'),
    errorClass: text('error_class'),
    hasToolCall: integer('has_tool_call', { mode: 'boolean' }),
    stopReason: text('stop_reason'),
  },
  (t) => [
    primaryKey({
      columns: [t.traceId, t.spanId],
      name: 'llm_request_spans_pk',
    }),
    foreignKey({
      columns: [t.traceId, t.spanId],
      foreignColumns: [spans.traceId, spans.spanId],
      name: 'llm_request_spans_span_fk',
    }),
    index('llm_request_spans_request_id_idx').on(t.requestId),
    index('llm_request_spans_model_idx').on(t.model),
  ],
);

export const toolSpans = sqliteTable(
  'tool_spans',
  {
    ...spanKey(),
    toolName: text('tool_name')
      .notNull()
      .references(() => toolNames.toolName),
    toolUseId: text('tool_use_id').notNull(),
    durationMs: integer('duration_ms').notNull(),
    resultTokens: integer('result_tokens'),
    bashCommandClass: text('bash_command_class'),
    bashArgv0: text('bash_argv0'),
    agentId: text('agent_id').references(() => agents.agentId),
    filePath: text('file_path'),
    fullCommand: text('full_command'),
    skillName: text('skill_name'),
    subagentType: text('subagent_type'),
  },
  (t) => [
    primaryKey({ columns: [t.traceId, t.spanId], name: 'tool_spans_pk' }),
    foreignKey({
      columns: [t.traceId, t.spanId],
      foreignColumns: [spans.traceId, spans.spanId],
      name: 'tool_spans_span_fk',
    }),
    index('tool_spans_tool_name_idx').on(t.toolName),
    index('tool_spans_tool_use_id_idx').on(t.toolUseId),
  ],
);

export const toolExecutionSpans = sqliteTable(
  'tool_execution_spans',
  {
    ...spanKey(),
    toolUseId: text('tool_use_id').notNull(),
    durationMs: integer('duration_ms').notNull(),
    success: integer('success', { mode: 'boolean' }).notNull(),
    error: text('error'),
    errorClass: text('error_class'),
  },
  (t) => [
    primaryKey({
      columns: [t.traceId, t.spanId],
      name: 'tool_execution_spans_pk',
    }),
    foreignKey({
      columns: [t.traceId, t.spanId],
      foreignColumns: [spans.traceId, spans.spanId],
      name: 'tool_execution_spans_span_fk',
    }),
    index('tool_execution_spans_tool_use_id_idx').on(t.toolUseId),
  ],
);

export const toolBlockedOnUserSpans = sqliteTable(
  'tool_blocked_on_user_spans',
  {
    ...spanKey(),
    durationMs: integer('duration_ms').notNull(),
    decision: text('decision').notNull(),
    source: text('source'),
  },
  (t) => [
    primaryKey({
      columns: [t.traceId, t.spanId],
      name: 'tool_blocked_on_user_spans_pk',
    }),
    foreignKey({
      columns: [t.traceId, t.spanId],
      foreignColumns: [spans.traceId, spans.spanId],
      name: 'tool_blocked_on_user_spans_span_fk',
    }),
  ],
);

export const toolOutputs = sqliteTable(
  'tool_outputs',
  {
    ...spanKey(),
    timestamp: text('timestamp').notNull(),
    content: text('content'),
    contentOriginalLength: integer('content_original_length'),
    output: text('output'),
    outputOriginalLength: integer('output_original_length'),
    diff: text('diff'),
    diffOriginalLength: integer('diff_original_length'),
    filePath: text('file_path'),
    bashCommand: text('bash_command'),
  },
  (t) => [
    primaryKey({ columns: [t.traceId, t.spanId], name: 'tool_outputs_pk' }),
    foreignKey({
      columns: [t.traceId, t.spanId],
      foreignColumns: [spans.traceId, spans.spanId],
      name: 'tool_outputs_span_fk',
    }),
  ],
);

export const assistantResponses = sqliteTable(
  'assistant_responses',
  {
    messageUuid: text('message_uuid').notNull(),
    toolUseId: text('tool_use_id').notNull().default(''),
    timestamp: text('timestamp').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    promptId: text('prompt_id'),
    agentId: text('agent_id').references(() => agents.agentId),
    requestId: text('request_id'),
    model: text('model').notNull(),
    querySource: text('query_source'),
    response: text('response').notNull(),
    responseOriginalLength: integer('response_original_length').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.messageUuid, t.toolUseId],
      name: 'assistant_responses_pk',
    }),
    index('assistant_responses_timestamp_idx').on(t.timestamp),
    index('assistant_responses_session_time_idx').on(t.sessionId, t.timestamp),
    index('assistant_responses_request_id_idx').on(t.requestId),
  ],
);

export type InsertRawLog = typeof rawLogs.$inferInsert;
export type InsertAssistantResponse = typeof assistantResponses.$inferInsert;
export type InsertRawSpan = typeof rawSpans.$inferInsert;
export type InsertRawSpanEvent = typeof rawSpanEvents.$inferInsert;
export type InsertRawSpanLink = typeof rawSpanLinks.$inferInsert;
export type InsertSpan = typeof spans.$inferInsert;
export type InsertToolName = typeof toolNames.$inferInsert;
export type InsertWorkflowRun = typeof workflowRuns.$inferInsert;
export type InsertAgent = typeof agents.$inferInsert;
export type InsertInteractionSpan = typeof interactionSpans.$inferInsert;
export type InsertLlmRequestSpan = typeof llmRequestSpans.$inferInsert;
export type InsertToolSpan = typeof toolSpans.$inferInsert;
export type InsertToolExecutionSpan = typeof toolExecutionSpans.$inferInsert;
export type InsertToolBlockedOnUserSpan =
  typeof toolBlockedOnUserSpans.$inferInsert;
export type InsertToolOutput = typeof toolOutputs.$inferInsert;
export type InsertRawMetric = typeof rawMetrics.$inferInsert;
export type InsertSession = typeof sessions.$inferInsert;
export type InsertPlugin = typeof plugins.$inferInsert;
export type InsertSkillEvent = typeof skillEvents.$inferInsert;
export type InsertPluginEvent = typeof pluginEvents.$inferInsert;
export type InsertUsageEvent = typeof usageEvents.$inferInsert;
export type InsertCostAmount = typeof costAmounts.$inferInsert;
export type InsertTokenAmount = typeof tokenAmounts.$inferInsert;
export type InsertSessionCount = typeof sessionCounts.$inferInsert;
export type InsertApiRequest = typeof apiRequests.$inferInsert;
export type InsertCompaction = typeof compaction.$inferInsert;
export type InsertUserPrompt = typeof userPrompt.$inferInsert;
export type InsertApiError = typeof apiErrors.$inferInsert;
export type InsertSubagentCompletion = typeof subagentCompletions.$inferInsert;
export type InsertToolDecision = typeof toolDecisions.$inferInsert;
export type InsertToolResult = typeof toolResults.$inferInsert;
export type InsertHookExecution = typeof hookExecutions.$inferInsert;
export type InsertActiveTime = typeof activeTime.$inferInsert;
export type InsertEventCatalog = typeof eventCatalog.$inferInsert;
export type InsertMetricCatalog = typeof metricCatalog.$inferInsert;
