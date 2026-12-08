import type {
  InsertInteractionSpan,
  InsertLlmRequestSpan,
  InsertRawSpan,
  InsertSpan,
  InsertToolBlockedOnUserSpan,
  InsertToolExecutionSpan,
  InsertToolOutput,
  InsertToolSpan,
} from '../db/schema';
import {
  ATTR,
  type OtlpSpan,
  type OtlpTracesPayload,
  SPAN,
  SPAN_EVENT,
  extractAttrBool,
  extractAttrInt,
  extractAttrString,
  nanoToIso,
} from './otlp';

export type SessionObservation = {
  sessionId: string;
  userEmail: string;
  appVersion: string;
  timestamp: string;
  entrypoint: string | undefined;
  terminalType: string | undefined;
};

export type TraceRows = {
  rawSpans: InsertRawSpan[];
  sessions: SessionObservation[];
  spans: InsertSpan[];
  interactionSpans: InsertInteractionSpan[];
  llmRequestSpans: InsertLlmRequestSpan[];
  toolSpans: InsertToolSpan[];
  toolExecutionSpans: InsertToolExecutionSpan[];
  toolBlockedOnUserSpans: InsertToolBlockedOnUserSpan[];
  toolOutputs: InsertToolOutput[];
};

// OTLP のトレース 1 リクエストを、テーブルごとの INSERT 行へ振り分ける
export function buildTraceRows(payload: OtlpTracesPayload): TraceRows {
  const rows: TraceRows = {
    rawSpans: [],
    sessions: [],
    spans: [],
    interactionSpans: [],
    llmRequestSpans: [],
    toolSpans: [],
    toolExecutionSpans: [],
    toolBlockedOnUserSpans: [],
    toolOutputs: [],
  };
  const sessionsById = new Map<string, SessionObservation>();

  for (const resourceSpan of payload.resourceSpans ?? []) {
    const serviceVersion = extractAttrString(
      resourceSpan.resource?.attributes,
      ATTR.SERVICE_VERSION,
      '',
    );
    for (const scopeSpan of resourceSpan.scopeSpans ?? []) {
      for (const span of scopeSpan.spans ?? []) {
        const startTime = nanoToIso(span.startTimeUnixNano);
        rows.rawSpans.push({
          timestamp: startTime,
          spanName: span.name,
          raw: JSON.stringify(span),
        });

        const attrs = span.attributes;
        const sessionId = extractAttrString(attrs, ATTR.SESSION_ID, '');
        if (!sessionId) {
          continue;
        }
        observeSession(sessionsById, {
          sessionId,
          userEmail: extractAttrString(attrs, ATTR.USER_EMAIL, ''),
          appVersion: extractAttrString(
            attrs,
            ATTR.APP_VERSION,
            serviceVersion,
          ),
          timestamp: startTime,
          entrypoint: extractAttrString(attrs, ATTR.APP_ENTRYPOINT),
          terminalType: extractAttrString(attrs, ATTR.TERMINAL_TYPE),
        });

        const key = { traceId: span.traceId, spanId: span.spanId };
        rows.spans.push({
          ...key,
          parentSpanId: span.parentSpanId ?? '',
          name: span.name,
          sessionId,
          startTime,
          endTime: nanoToIso(span.endTimeUnixNano ?? span.startTimeUnixNano),
          statusCode: span.status?.code ?? 0,
          statusMessage: span.status?.message ?? '',
        });
        pushTypedRow(rows, span, key);
      }
    }
  }

  rows.sessions = [...sessionsById.values()];
  return rows;
}

function observeSession(
  sessionsById: Map<string, SessionObservation>,
  observation: SessionObservation,
): void {
  const current = sessionsById.get(observation.sessionId);
  if (!current || observation.timestamp > current.timestamp) {
    sessionsById.set(observation.sessionId, observation);
  }
}

function pushTypedRow(
  rows: TraceRows,
  span: OtlpSpan,
  key: { traceId: string; spanId: string },
): void {
  const attrs = span.attributes;

  if (span.name === SPAN.INTERACTION) {
    rows.interactionSpans.push({
      ...key,
      userPrompt: extractAttrString(attrs, ATTR.USER_PROMPT, ''),
      userPromptLength: extractAttrInt(attrs, ATTR.USER_PROMPT_LENGTH, 0),
      interactionSequence: extractAttrInt(attrs, ATTR.INTERACTION_SEQUENCE, 0),
      parentSource: extractAttrString(attrs, ATTR.PARENT_SOURCE),
      durationMs: extractAttrInt(attrs, ATTR.INTERACTION_DURATION_MS, 0),
    });
    return;
  }

  if (span.name === SPAN.LLM_REQUEST) {
    rows.llmRequestSpans.push({
      ...key,
      model: extractAttrString(attrs, ATTR.MODEL, ''),
      querySource: extractAttrString(attrs, ATTR.QUERY_SOURCE),
      querySourceSafe: extractAttrString(attrs, ATTR.QUERY_SOURCE_SAFE),
      agentId: extractAttrString(attrs, ATTR.AGENT_ID),
      parentAgentId: extractAttrString(attrs, ATTR.PARENT_AGENT_ID),
      workflowRunId: extractAttrString(attrs, ATTR.WORKFLOW_RUN_ID),
      workflowName: extractAttrString(attrs, ATTR.WORKFLOW_NAME),
      speed: extractAttrString(attrs, ATTR.SPEED),
      effort: extractAttrString(attrs, ATTR.EFFORT),
      llmRequestContext: extractAttrString(attrs, ATTR.LLM_REQUEST_CONTEXT),
      durationMs: extractAttrInt(attrs, ATTR.DURATION_MS, 0),
      ttftMs: extractAttrInt(attrs, ATTR.TTFT_MS),
      firstContentMs: extractAttrInt(attrs, ATTR.FIRST_CONTENT_MS),
      inputTokens: extractAttrInt(attrs, ATTR.INPUT_TOKENS, 0),
      outputTokens: extractAttrInt(attrs, ATTR.OUTPUT_TOKENS, 0),
      cacheReadTokens: extractAttrInt(attrs, ATTR.CACHE_READ_TOKENS, 0),
      cacheCreationTokens: extractAttrInt(attrs, ATTR.CACHE_CREATION_TOKENS, 0),
      requestId: extractAttrString(attrs, ATTR.REQUEST_ID),
      clientRequestId: extractAttrString(attrs, ATTR.CLIENT_REQUEST_ID),
      attempt: extractAttrInt(attrs, ATTR.ATTEMPT, 0),
      success: extractAttrBool(attrs, ATTR.SUCCESS, false),
      statusCode: extractAttrInt(attrs, ATTR.STATUS_CODE),
      error: extractAttrString(attrs, ATTR.ERROR),
      errorClass: extractAttrString(attrs, ATTR.ERROR_CLASS),
      hasToolCall: extractAttrBool(attrs, ATTR.RESPONSE_HAS_TOOL_CALL),
      stopReason: extractAttrString(attrs, ATTR.STOP_REASON),
    });
    return;
  }

  if (span.name === SPAN.TOOL) {
    rows.toolSpans.push({
      ...key,
      toolName: extractAttrString(attrs, ATTR.TOOL_NAME, ''),
      toolNameSafe: extractAttrString(attrs, ATTR.TOOL_NAME_SAFE),
      toolUseId: extractAttrString(attrs, ATTR.TOOL_USE_ID, ''),
      durationMs: extractAttrInt(attrs, ATTR.DURATION_MS, 0),
      resultTokens: extractAttrInt(attrs, ATTR.RESULT_TOKENS),
      bashCommandClass: extractAttrString(attrs, ATTR.BASH_COMMAND_CLASS),
      bashArgv0: extractAttrString(attrs, ATTR.BASH_ARGV0),
      agentId: extractAttrString(attrs, ATTR.AGENT_ID),
      parentAgentId: extractAttrString(attrs, ATTR.PARENT_AGENT_ID),
      workflowRunId: extractAttrString(attrs, ATTR.WORKFLOW_RUN_ID),
      workflowName: extractAttrString(attrs, ATTR.WORKFLOW_NAME),
      filePath: extractAttrString(attrs, ATTR.FILE_PATH),
      fullCommand: extractAttrString(attrs, ATTR.FULL_COMMAND),
      skillName: extractAttrString(attrs, ATTR.SKILL_NAME_SPAN),
      subagentType: extractAttrString(attrs, ATTR.SUBAGENT_TYPE),
    });
    const toolOutput = span.events?.find(
      (e) => e.name === SPAN_EVENT.TOOL_OUTPUT,
    );
    if (toolOutput) {
      const eventAttrs = toolOutput.attributes;
      rows.toolOutputs.push({
        ...key,
        timestamp: nanoToIso(toolOutput.timeUnixNano),
        content: extractAttrString(eventAttrs, ATTR.CONTENT),
        contentTruncated: extractAttrBool(eventAttrs, ATTR.CONTENT_TRUNCATED),
        contentOriginalLength: extractAttrInt(
          eventAttrs,
          ATTR.CONTENT_ORIGINAL_LENGTH,
        ),
        output: extractAttrString(eventAttrs, ATTR.OUTPUT),
        outputTruncated: extractAttrBool(eventAttrs, ATTR.OUTPUT_TRUNCATED),
        outputOriginalLength: extractAttrInt(
          eventAttrs,
          ATTR.OUTPUT_ORIGINAL_LENGTH,
        ),
        diff: extractAttrString(eventAttrs, ATTR.DIFF),
        diffTruncated: extractAttrBool(eventAttrs, ATTR.DIFF_TRUNCATED),
        diffOriginalLength: extractAttrInt(
          eventAttrs,
          ATTR.DIFF_ORIGINAL_LENGTH,
        ),
        filePath: extractAttrString(eventAttrs, ATTR.FILE_PATH),
        bashCommand: extractAttrString(eventAttrs, ATTR.BASH_COMMAND),
      });
    }
    return;
  }

  if (span.name === SPAN.TOOL_EXECUTION) {
    rows.toolExecutionSpans.push({
      ...key,
      toolUseId: extractAttrString(attrs, ATTR.TOOL_USE_ID, ''),
      durationMs: extractAttrInt(attrs, ATTR.DURATION_MS, 0),
      success: extractAttrBool(attrs, ATTR.SUCCESS, false),
      error: extractAttrString(attrs, ATTR.ERROR),
      errorClass: extractAttrString(attrs, ATTR.ERROR_CLASS),
    });
    return;
  }

  if (span.name === SPAN.TOOL_BLOCKED_ON_USER) {
    rows.toolBlockedOnUserSpans.push({
      ...key,
      durationMs: extractAttrInt(attrs, ATTR.DURATION_MS, 0),
      decision: extractAttrString(attrs, ATTR.DECISION, ''),
      source: extractAttrString(attrs, ATTR.SOURCE),
    });
  }
}
