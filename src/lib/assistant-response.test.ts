import { describe, expect, it } from 'bun:test';
import { toAssistantResponseRow } from './assistant-response';

function attr(key: string, value: string | number) {
  if (typeof value === 'string') {
    return { key, value: { stringValue: value } };
  }
  return { key, value: { intValue: value } };
}

const context = {
  timestamp: '2026-12-09T01:00:00.000Z',
  sessionId: 'session-1',
};

function replyAttrs(overrides: Record<string, string | number | undefined>) {
  const values: Record<string, string | number | undefined> = {
    'event.name': 'assistant_response',
    'message.uuid': 'uuid-1',
    response: '静的検査はPASSです。',
    response_length: 120,
    model: 'claude-opus-5-5',
    request_id: 'req_011',
    'prompt.id': 'prompt-1',
    query_source: 'repl_main_thread',
    ...overrides,
  };
  return Object.entries(values).flatMap(([key, value]) =>
    value === undefined ? [] : [attr(key, value)],
  );
}

describe('toAssistantResponseRow', () => {
  it('テキストの返答のとき、本文と付随情報を1行にし、tool_use_idを空文字にすること', () => {
    const attrs = replyAttrs({ agent_id: 'a3f2c1b4d5e6f7a80' });

    const row = toAssistantResponseRow(attrs, context);

    expect(row).toEqual({
      messageUuid: 'uuid-1',
      toolUseId: '',
      timestamp: '2026-12-09T01:00:00.000Z',
      sessionId: 'session-1',
      promptId: 'prompt-1',
      agentId: 'a3f2c1b4d5e6f7a80',
      requestId: 'req_011',
      model: 'claude-opus-5-5',
      querySource: 'repl_main_thread',
      response: '静的検査はPASSです。',
      responseOriginalLength: 120,
    });
  });

  it('同じ応答の本文とツールのメッセージが同じmessage.uuidで届いたとき、主キーの異なる2行になること', () => {
    const text = replyAttrs({});
    const toolMessage = replyAttrs({
      response: 'テストが通りました',
      tool_use_id: 'toolu_01',
    });

    const rows = [text, toolMessage].map((attrs) =>
      toAssistantResponseRow(attrs, context),
    );

    expect(
      rows.map((row) => ({
        messageUuid: row?.messageUuid,
        toolUseId: row?.toolUseId,
      })),
    ).toEqual([
      { messageUuid: 'uuid-1', toolUseId: '' },
      { messageUuid: 'uuid-1', toolUseId: 'toolu_01' },
    ]);
  });

  it('本文が<REDACTED>で届いたとき、行を作らないこと', () => {
    const attrs = replyAttrs({ response: '<REDACTED>' });

    const row = toAssistantResponseRow(attrs, context);

    expect(row).toBeNull();
  });

  it('message.uuidがないとき、行を作らないこと', () => {
    const attrs = replyAttrs({ 'message.uuid': undefined });

    const row = toAssistantResponseRow(attrs, context);

    expect(row).toBeNull();
  });
});
