import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { eventCatalog } from '../db/schema';
import {
  type CatalogEntry,
  catalogMapToRows,
  recordCatalogObservation,
} from '../lib/catalog';
import { chunkForInsert, runBatch } from '../lib/d1';
import { factory } from '../lib/factory';
import {
  type EventHandler,
  type EventSink,
  findEvent,
  flatAttributes,
} from '../lib/log-events';
import {
  ATTR,
  OtlpLogsPayloadSchema,
  extractAttrString,
  nanoToIso,
} from '../lib/otlp';
import { pluginIdFromAttrs, resolvePluginIds } from '../lib/plugin';
import {
  type RawLogRecord,
  flattenAttributes,
  nowUnixNano,
  rawLogStatements,
} from '../lib/raw';
import {
  type SessionRows,
  observeSession,
  upsertSessionStatements,
} from '../lib/session';

const handler = factory.defineHandler({ json: OtlpLogsPayloadSchema })(
  async (c, { json: payload }) => {
    const db = drizzle(c.env.claude_code_analytics_db);
    const pluginIds = await resolvePluginIds(
      db,
      (payload.resourceLogs ?? [])
        .flatMap((r) => r.scopeLogs ?? [])
        .flatMap((s) => s.logRecords ?? [])
        .map((record) => record.attributes)
        .filter(
          (attrs) =>
            extractAttrString(attrs, ATTR.SESSION_ID) &&
            findEvent(extractAttrString(attrs, ATTR.EVENT_NAME))
              ?.resolvesPlugin,
        ),
    );

    const sessionRows: SessionRows = new Map();
    const rawLogRecords: RawLogRecord[] = [];
    const catalogMap = new Map<string, CatalogEntry>();
    const sinks = new Map<EventHandler, EventSink>();

    for (const resourceLog of payload.resourceLogs ?? []) {
      const appVersion = extractAttrString(
        resourceLog.resource?.attributes,
        ATTR.SERVICE_VERSION,
        '',
      );
      for (const scopeLog of resourceLog.scopeLogs ?? []) {
        for (const record of scopeLog.logRecords ?? []) {
          const rawAttributes = flattenAttributes(record.attributes);
          const attributes = flatAttributes(rawAttributes);
          const eventName = attributes['event.name'];
          const sessionId = attributes['session.id'];
          const timestamp = nanoToIso(record.timeUnixNano);

          rawLogRecords.push({
            log: {
              timeUnixNano: record.timeUnixNano ?? nowUnixNano(),
              observedTimeUnixNano: record.observedTimeUnixNano,
              traceId: record.traceId,
              spanId: record.spanId,
              flags: record.flags,
              body: record.body?.stringValue,
              droppedAttributesCount: record.droppedAttributesCount,
            },
            attributes: rawAttributes,
          });

          recordCatalogObservation(catalogMap, {
            name: eventName,
            timestamp,
            version: appVersion,
          });

          if (!sessionId) {
            continue;
          }

          observeSession(sessionRows, {
            sessionId,
            userEmail: attributes['user.email'] ?? '',
            appVersion,
            timestamp,
            entrypoint: attributes['app.entrypoint'],
            terminalType: attributes['terminal.type'],
          });

          const event = findEvent(eventName);
          if (!event) {
            continue;
          }
          let sink = sinks.get(event);
          if (!sink) {
            sink = event.createSink();
            sinks.set(event, sink);
          }
          sink.add(
            attributes,
            { timestamp, sessionId },
            event.resolvesPlugin
              ? pluginIdFromAttrs(pluginIds, record.attributes)
              : null,
          );
        }
      }
    }

    const catalogRows = catalogMapToRows(catalogMap);

    await runBatch(db, upsertSessionStatements(db, sessionRows));
    await Promise.all([
      runBatch(db, rawLogStatements(db, rawLogRecords)),
      ...[...sinks.values()].flatMap((sink) => sink.writes(db)),
      ...chunkForInsert(eventCatalog, catalogRows).map((rows) =>
        db
          .insert(eventCatalog)
          .values(rows)
          .onConflictDoUpdate({
            target: eventCatalog.name,
            set: {
              lastSeenAt: sql`CASE WHEN excluded.last_seen_at > ${eventCatalog.lastSeenAt} THEN excluded.last_seen_at ELSE ${eventCatalog.lastSeenAt} END`,
              lastSeenVersion: sql`CASE WHEN excluded.last_seen_at > ${eventCatalog.lastSeenAt} THEN excluded.last_seen_version ELSE ${eventCatalog.lastSeenVersion} END`,
            },
          }),
      ),
    ]);

    return { partialSuccess: {} };
  },
);

export const logsRoute = factory.createApp().post('/', handler);
