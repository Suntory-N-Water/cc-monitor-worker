import { sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { type InsertSession, sessions } from '../db/schema';
import { chunkForInsert } from './d1';

export type SessionObservation = {
  sessionId: string;
  userEmail: string;
  appVersion: string;
  timestamp: string;
  entrypoint?: string | undefined;
  terminalType?: string | undefined;
};

export type SessionRows = Map<string, InsertSession>;

export function observeSession(
  rows: SessionRows,
  observation: SessionObservation,
): void {
  const { sessionId, timestamp } = observation;
  if (!sessionId) {
    return;
  }
  const current = rows.get(sessionId);
  if (!current) {
    rows.set(sessionId, {
      id: sessionId,
      userEmail: observation.userEmail,
      appVersion: observation.appVersion,
      firstSeenAt: timestamp,
      lastSeenAt: timestamp,
      entrypoint: observation.entrypoint,
      terminalType: observation.terminalType,
    });
    return;
  }
  const isLatest = timestamp >= current.lastSeenAt;
  const isEarliest = timestamp < current.firstSeenAt;
  const [newer, older] = isLatest
    ? [observation, current]
    : [current, observation];
  rows.set(sessionId, {
    id: sessionId,
    userEmail: newer.userEmail,
    appVersion: newer.appVersion,
    firstSeenAt: isEarliest ? timestamp : current.firstSeenAt,
    lastSeenAt: isLatest ? timestamp : current.lastSeenAt,
    entrypoint: newer.entrypoint ?? older.entrypoint,
    terminalType: newer.terminalType ?? older.terminalType,
  });
}

export function upsertSessionStatements(
  db: DrizzleD1Database,
  rows: SessionRows,
): BatchItem<'sqlite'>[] {
  return chunkForInsert(sessions, [...rows.values()]).map((chunk) =>
    db
      .insert(sessions)
      .values(chunk)
      .onConflictDoUpdate({
        target: sessions.id,
        set: {
          userEmail: sql`excluded.user_email`,
          appVersion: sql`excluded.app_version`,
          // 属性を持たない経路(メトリクス)からの更新で既存値を消さない
          entrypoint: sql`COALESCE(excluded.entrypoint, ${sessions.entrypoint})`,
          terminalType: sql`COALESCE(excluded.terminal_type, ${sessions.terminalType})`,
          firstSeenAt: sql`CASE WHEN excluded.first_seen_at < ${sessions.firstSeenAt} THEN excluded.first_seen_at ELSE ${sessions.firstSeenAt} END`,
          lastSeenAt: sql`CASE WHEN excluded.last_seen_at > ${sessions.lastSeenAt} THEN excluded.last_seen_at ELSE ${sessions.lastSeenAt} END`,
        },
      }),
  );
}
