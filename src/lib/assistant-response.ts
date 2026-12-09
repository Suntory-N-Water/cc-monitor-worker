import type { InsertAssistantResponse } from '../db/schema';
import {
  ATTR,
  type OtlpAttribute,
  extractAttrInt,
  extractAttrString,
} from './otlp';

// OTEL_LOG_ASSISTANT_RESPONSES(未設定なら OTEL_LOG_USER_PROMPTS)が無効のとき、本文はこの文字列で届く
const REDACTED = '<REDACTED>';

export function toAssistantResponseRow(
  attrs: OtlpAttribute[] | undefined,
  context: { timestamp: string; sessionId: string },
): InsertAssistantResponse | null {
  const messageUuid = extractAttrString(attrs, ATTR.MESSAGE_UUID);
  const response = extractAttrString(attrs, ATTR.RESPONSE, '');
  if (!messageUuid || response === REDACTED) {
    return null;
  }
  return {
    messageUuid,
    toolUseId: extractAttrString(attrs, ATTR.TOOL_USE_ID, ''),
    timestamp: context.timestamp,
    sessionId: context.sessionId,
    promptId: extractAttrString(attrs, ATTR.PROMPT_ID),
    agentId: extractAttrString(attrs, ATTR.AGENT_ID),
    requestId: extractAttrString(attrs, ATTR.REQUEST_ID),
    model: extractAttrString(attrs, ATTR.MODEL, ''),
    querySource: extractAttrString(attrs, ATTR.QUERY_SOURCE),
    response,
    responseOriginalLength: extractAttrInt(
      attrs,
      ATTR.RESPONSE_LENGTH,
      response.length,
    ),
  };
}
