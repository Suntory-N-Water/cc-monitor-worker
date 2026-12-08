import type {
  InsertAgent,
  InsertInteractionSpan,
  InsertLlmRequestSpan,
  InsertSpan,
  InsertToolBlockedOnUserSpan,
  InsertToolExecutionSpan,
  InsertToolName,
  InsertToolOutput,
  InsertToolSpan,
  InsertWorkflowRun,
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
import { type RawSpanRecord, flattenAttributes, nowUnixNano } from './raw';

export type SessionObservation = {
  sessionId: string;
  userEmail: string;
  appVersion: string;
  timestamp: string;
  entrypoint: string | undefined;
  terminalType: string | undefined;
};

export type TraceRows = {
  rawSpans: RawSpanRecord[];
  sessions: SessionObservation[];
  spans: InsertSpan[];
  toolNames: InsertToolName[];
  workflowRuns: InsertWorkflowRun[];
  agents: InsertAgent[];
  interactionSpans: InsertInteractionSpan[];
  llmRequestSpans: InsertLlmRequestSpan[];
  toolSpans: InsertToolSpan[];
  toolExecutionSpans: InsertToolExecutionSpan[];
  toolBlockedOnUserSpans: InsertToolBlockedOnUserSpan[];
  toolOutputs: InsertToolOutput[];
};

type Masters = {
  toolNames: Map<string, InsertToolName>;
  workflowRuns: Map<string, InsertWorkflowRun>;
  agents: Map<string, InsertAgent>;
};

export function buildTraceRows(payload: OtlpTracesPayload): TraceRows {
  const rows: TraceRows = {
    rawSpans: [],
    sessions: [],
    spans: [],
    toolNames: [],
    workflowRuns: [],
    agents: [],
    interactionSpans: [],
    llmRequestSpans: [],
    toolSpans: [],
    toolExecutionSpans: [],
    toolBlockedOnUserSpans: [],
    toolOutputs: [],
  };
  const sessionsById = new Map<string, SessionObservation>();
  const masters: Masters = {
    toolNames: new Map(),
    workflowRuns: new Map(),
    agents: new Map(),
  };

  for (const resourceSpan of payload.resourceSpans ?? []) {
    const serviceVersion = extractAttrString(
      resourceSpan.resource?.attributes,
      ATTR.SERVICE_VERSION,
      '',
    );
    for (const scopeSpan of resourceSpan.scopeSpans ?? []) {
      for (const span of scopeSpan.spans ?? []) {
        const startTime = nanoToIso(span.startTimeUnixNano);
        rows.rawSpans.push(toRawSpanRecord(span));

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

        rows.spans.push({
          traceId: span.traceId,
          spanId: span.spanId,
          parentSpanId: span.parentSpanId ?? '',
          name: span.name,
          sessionId,
          startTime,
          endTime: nanoToIso(span.endTimeUnixNano ?? span.startTimeUnixNano),
          statusCode: span.status?.code ?? 0,
          statusMessage: span.status?.message ?? '',
        });
        pushTypedRow(rows, masters, span);
      }
    }
  }

  rows.sessions = [...sessionsById.values()];
  rows.toolNames = [...masters.toolNames.values()];
  rows.workflowRuns = [...masters.workflowRuns.values()];
  rows.agents = [...masters.agents.values()];
  return rows;
}

function toRawSpanRecord(span: OtlpSpan): RawSpanRecord {
  return {
    span: {
      spanName: span.name,
      traceId: span.traceId,
      spanId: span.spanId,
      parentSpanId: span.parentSpanId,
      kind: span.kind,
      flags: span.flags,
      timeUnixNano: span.startTimeUnixNano ?? nowUnixNano(),
      endTimeUnixNano: span.endTimeUnixNano,
      statusCode: span.status?.code,
      statusMessage: span.status?.message,
      droppedAttributesCount: span.droppedAttributesCount,
      droppedEventsCount: span.droppedEventsCount,
      droppedLinksCount: span.droppedLinksCount,
    },
    attributes: flattenAttributes(span.attributes),
    events: (span.events ?? []).map((event, seq) => ({
      event: {
        seq,
        name: event.name,
        timeUnixNano: event.timeUnixNano,
        droppedAttributesCount: event.droppedAttributesCount,
      },
      attributes: flattenAttributes(event.attributes),
    })),
    links: (span.links ?? []).map((link, seq) => ({
      link: {
        seq,
        traceId: link.traceId,
        spanId: link.spanId,
        flags: link.flags,
        droppedAttributesCount: link.droppedAttributesCount,
      },
      attributes: flattenAttributes(link.attributes),
    })),
  };
}

function observeAgent(
  masters: Masters,
  attrs: OtlpSpan['attributes'],
): string | undefined {
  const agentId = extractAttrString(attrs, ATTR.AGENT_ID);
  if (!agentId) {
    return undefined;
  }
  const parentAgentId = extractAttrString(attrs, ATTR.PARENT_AGENT_ID);
  const workflowRunId = extractAttrString(attrs, ATTR.WORKFLOW_RUN_ID);
  if (workflowRunId) {
    const workflowName = extractAttrString(attrs, ATTR.WORKFLOW_NAME);
    const current = masters.workflowRuns.get(workflowRunId);
    masters.workflowRuns.set(workflowRunId, {
      workflowRunId,
      workflowName: current?.workflowName ?? workflowName,
    });
  }
  const current = masters.agents.get(agentId);
  masters.agents.set(agentId, {
    agentId,
    parentAgentId: current?.parentAgentId ?? parentAgentId,
    workflowRunId: current?.workflowRunId ?? workflowRunId,
  });
  return agentId;
}

function observeToolName(
  masters: Masters,
  attrs: OtlpSpan['attributes'],
): string {
  const toolName = extractAttrString(attrs, ATTR.TOOL_NAME, '');
  const toolNameSafe = extractAttrString(attrs, ATTR.TOOL_NAME_SAFE);
  const current = masters.toolNames.get(toolName);
  masters.toolNames.set(toolName, {
    toolName,
    toolNameSafe: current?.toolNameSafe ?? toolNameSafe,
  });
  return toolName;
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

function pushTypedRow(rows: TraceRows, masters: Masters, span: OtlpSpan): void {
  const attrs = span.attributes;
  const key = { traceId: span.traceId, spanId: span.spanId };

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
      querySourceSafe: extractAttrString(attrs, ATTR.QUERY_SOURCE_SAFE),
      agentId: observeAgent(masters, attrs),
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
      toolName: observeToolName(masters, attrs),
      toolUseId: extractAttrString(attrs, ATTR.TOOL_USE_ID, ''),
      durationMs: extractAttrInt(attrs, ATTR.DURATION_MS, 0),
      resultTokens: extractAttrInt(attrs, ATTR.RESULT_TOKENS),
      bashCommandClass: extractAttrString(attrs, ATTR.BASH_COMMAND_CLASS),
      bashArgv0: extractAttrString(attrs, ATTR.BASH_ARGV0),
      agentId: observeAgent(masters, attrs),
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
        contentOriginalLength: extractAttrInt(
          eventAttrs,
          ATTR.CONTENT_ORIGINAL_LENGTH,
        ),
        output: extractAttrString(eventAttrs, ATTR.OUTPUT),
        outputOriginalLength: extractAttrInt(
          eventAttrs,
          ATTR.OUTPUT_ORIGINAL_LENGTH,
        ),
        diff: extractAttrString(eventAttrs, ATTR.DIFF),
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
