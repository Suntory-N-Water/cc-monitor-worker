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

    for (const session of rows.sessions) {
      await upsertSession(db, session);
    }

    const insertIgnoringDuplicates = <T extends SQLiteTable>(
      table: T,
      values: T['$inferInsert'][],
    ) =>
      chunkForInsert(table, values).map((chunk) =>
        db.insert(table).values(chunk).onConflictDoNothing(),
      );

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
