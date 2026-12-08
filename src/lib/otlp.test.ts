import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import { OtlpLogsPayloadSchema } from './otlp';

describe('OtlpLogsPayloadSchema', () => {
  it('assistant_response の本文が既定の上限 61440 字のとき、ログを受け付けること', () => {
    // CLAUDE_CODE_OTEL_CONTENT_MAX_LENGTH の既定値(61440)ちょうどの本文
    const response = 'あ'.repeat(61440);
    const payload = {
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                {
                  timeUnixNano: '1796741478792000000',
                  attributes: [
                    {
                      key: 'event.name',
                      value: { stringValue: 'assistant_response' },
                    },
                    { key: 'response', value: { stringValue: response } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const result = v.safeParse(OtlpLogsPayloadSchema, payload);

    expect(result.issues).toBeUndefined();
  });
});
