import type { BatchItem } from 'drizzle-orm/batch';
import { drizzle } from 'drizzle-orm/d1';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import {
  interactionSpans,
  llmRequestSpans,
  rawSpans,
  spans,
  toolBlockedOnUserSpans,
  toolExecutionSpans,
  toolOutputs,
  toolSpans,
} from '../db/schema';
import { chunkForInsert } from '../lib/d1';
import { factory } from '../lib/factory';
import { OtlpTracesPayloadSchema } from '../lib/otlp';
import { upsertSession } from '../lib/session';
import { buildTraceRows } from '../lib/traces';

const handler = factory.defineHandler({ json: OtlpTracesPayloadSchema })(
  async (c, { json: payload }) => {
    const db = drizzle(c.env.claude_code_analytics_db);
    const rows = buildTraceRows(payload);

    // spans.session_id の外部キーを満たすため、先に sessions を作る
    for (const session of rows.sessions) {
      await upsertSession(db, session);
    }

    // 再送されたスパンは主キーの衝突を無視して読み飛ばす
    const insertIgnoringDuplicates = <T extends SQLiteTable>(
      table: T,
      values: T['$inferInsert'][],
    ) =>
      chunkForInsert(table, values).map((chunk) =>
        db.insert(table).values(chunk).onConflictDoNothing(),
      );

    // サブタイプ表は spans への外部キーを持つため、spans の後に並べる。
    // batch は 1 トランザクションで順に実行される
    const statements: BatchItem<'sqlite'>[] = [
      ...chunkForInsert(rawSpans, rows.rawSpans).map((chunk) =>
        db.insert(rawSpans).values(chunk),
      ),
      ...insertIgnoringDuplicates(spans, rows.spans),
      ...insertIgnoringDuplicates(interactionSpans, rows.interactionSpans),
      ...insertIgnoringDuplicates(llmRequestSpans, rows.llmRequestSpans),
      ...insertIgnoringDuplicates(toolSpans, rows.toolSpans),
      ...insertIgnoringDuplicates(toolExecutionSpans, rows.toolExecutionSpans),
      ...insertIgnoringDuplicates(
        toolBlockedOnUserSpans,
        rows.toolBlockedOnUserSpans,
      ),
      // 本文は 1 件で最大 60KB を超えうるため、1 文に 1 行だけ入れる
      ...rows.toolOutputs.map((row) =>
        db.insert(toolOutputs).values(row).onConflictDoNothing(),
      ),
    ];

    const [first, ...rest] = statements;
    if (first) {
      await db.batch([first, ...rest]);
    }

    return { partialSuccess: {} };
  },
);

export const tracesRoute = factory.createApp().post('/', handler);
