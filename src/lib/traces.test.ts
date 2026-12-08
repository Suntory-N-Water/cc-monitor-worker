import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import { OtlpTracesPayloadSchema } from './otlp';
import { buildTraceRows } from './traces';

const TRACE_ID = '60dc822237dc434a9a72e53d175e8ccd';

function attr(key: string, value: string | number | boolean) {
  if (typeof value === 'string') {
    return { key, value: { stringValue: value } };
  }
  if (typeof value === 'number') {
    return { key, value: { intValue: value } };
  }
  return { key, value: { boolValue: value } };
}

const standardAttrs = [
  attr('session.id', 'session-1'),
  attr('user.email', 'user@example.com'),
  attr('app.version', '2.1.339'),
];

// Claude Code 2.1.339 が実際に送ったペイロードの形を、値だけ匿名化して再現した。
// 親の interaction スパンは、子の tool スパンより後のバッチで届く
const childBatch = {
  resourceSpans: [
    {
      resource: { attributes: [attr('service.version', '2.1.339')] },
      scopeSpans: [
        {
          scope: {
            name: 'com.anthropic.claude_code.tracing',
            version: '1.0.0',
          },
          spans: [
            {
              traceId: TRACE_ID,
              spanId: '3b6bfee7de98c658',
              parentSpanId: '4e32700b9ad6ed4a',
              name: 'claude_code.tool',
              kind: 1,
              startTimeUnixNano: '1796742596519000000',
              endTimeUnixNano: '1796742596533000000',
              attributes: [
                ...standardAttrs,
                attr('span.type', 'tool'),
                attr('tool_name', 'Read'),
                attr('tool_use_id', 'toolu_01'),
                attr('duration_ms', 14),
              ],
              events: [
                {
                  name: 'tool.output',
                  timeUnixNano: '1796742596533000000',
                  attributes: [
                    attr('file_path', '/repo/package.json'),
                    attr('content', 'い'.repeat(61440)),
                  ],
                },
              ],
              status: { code: 0 },
              links: [],
              flags: 257,
            },
          ],
        },
      ],
    },
  ],
};

const parentBatch = {
  resourceSpans: [
    {
      resource: { attributes: [attr('service.version', '2.1.339')] },
      scopeSpans: [
        {
          spans: [
            {
              traceId: TRACE_ID,
              spanId: '4e32700b9ad6ed4a',
              name: 'claude_code.interaction',
              startTimeUnixNano: '1796742595587000000',
              endTimeUnixNano: '1796742598689948500',
              attributes: [
                ...standardAttrs,
                attr('span.type', 'interaction'),
                attr('user_prompt', 'package.json を読んで'),
                attr('user_prompt_length', 17),
                attr('interaction.sequence', 1),
                attr('interaction.duration_ms', 3103),
              ],
              status: { code: 0 },
            },
          ],
        },
      ],
    },
  ],
};

describe('buildTraceRows', () => {
  it('子のスパンが親より先に別のバッチで届いたとき、trace_id と parent_span_id で親子をたどれる行になり、ツール出力の本文が欠けずに残ること', () => {
    const child = v.parse(OtlpTracesPayloadSchema, childBatch);
    const parent = v.parse(OtlpTracesPayloadSchema, parentBatch);

    const childRows = buildTraceRows(child);
    const parentRows = buildTraceRows(parent);

    // 実データでは timeUnixNano 1796741478792000000 の event.timestamp が
    // 2026-12-08T14:51:18.792Z だった。開始時刻はそこから 1117.727 秒後
    expect(childRows.spans).toEqual([
      {
        traceId: TRACE_ID,
        spanId: '3b6bfee7de98c658',
        parentSpanId: '4e32700b9ad6ed4a',
        name: 'claude_code.tool',
        sessionId: 'session-1',
        startTime: '2026-12-08T15:09:56.519Z',
        endTime: '2026-12-08T15:09:56.533Z',
        statusCode: 0,
        statusMessage: '',
      },
    ]);
    expect(parentRows.spans).toEqual([
      {
        traceId: TRACE_ID,
        spanId: '4e32700b9ad6ed4a',
        parentSpanId: '',
        name: 'claude_code.interaction',
        sessionId: 'session-1',
        startTime: '2026-12-08T15:09:55.587Z',
        endTime: '2026-12-08T15:09:58.689Z',
        statusCode: 0,
        statusMessage: '',
      },
    ]);
    expect(childRows.toolSpans).toMatchObject([
      { toolName: 'Read', toolUseId: 'toolu_01', durationMs: 14 },
    ]);
    expect(childRows.toolOutputs).toHaveLength(1);
    expect(childRows.toolOutputs[0]?.filePath).toBe('/repo/package.json');
    expect(childRows.toolOutputs[0]?.content).toHaveLength(61440);
  });
});
