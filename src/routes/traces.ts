import { sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { drizzle } from 'drizzle-orm/d1';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import {
  agents,
  interactionSpans,
  llmRequestSpans,
  spans,
  toolBlockedOnUserSpans,
  toolExecutionSpans,
  toolNames,
  toolOutputs,
  toolSpans,
  workflowRuns,
} from '../db/schema';
import { chunkForInsert, runBatch } from '../lib/d1';
import { factory } from '../lib/factory';
import { OtlpTracesPayloadSchema } from '../lib/otlp';
import { rawSpanStatements } from '../lib/raw';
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

    const parentAgents = rows.agents.flatMap(({ parentAgentId }) =>
      parentAgentId ? [{ agentId: parentAgentId }] : [],
    );

    const statements: BatchItem<'sqlite'>[] = [
      ...rawSpanStatements(db, rows.rawSpans),
      ...insertIgnoringDuplicates(spans, rows.spans),
      ...chunkForInsert(workflowRuns, rows.workflowRuns).map((chunk) =>
        db
          .insert(workflowRuns)
          .values(chunk)
          .onConflictDoUpdate({
            target: workflowRuns.workflowRunId,
            set: {
              workflowName: sql`COALESCE(${workflowRuns.workflowName}, excluded.workflow_name)`,
            },
          }),
      ),
      ...insertIgnoringDuplicates(agents, parentAgents),
      ...chunkForInsert(agents, rows.agents).map((chunk) =>
        db
          .insert(agents)
          .values(chunk)
          .onConflictDoUpdate({
            target: agents.agentId,
            set: {
              parentAgentId: sql`COALESCE(${agents.parentAgentId}, excluded.parent_agent_id)`,
              workflowRunId: sql`COALESCE(${agents.workflowRunId}, excluded.workflow_run_id)`,
            },
          }),
      ),
      ...chunkForInsert(toolNames, rows.toolNames).map((chunk) =>
        db
          .insert(toolNames)
          .values(chunk)
          .onConflictDoUpdate({
            target: toolNames.toolName,
            set: {
              toolNameSafe: sql`COALESCE(${toolNames.toolNameSafe}, excluded.tool_name_safe)`,
            },
          }),
      ),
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

    await runBatch(db, statements);

    return { partialSuccess: {} };
  },
);

export const tracesRoute = factory.createApp().post('/', handler);
