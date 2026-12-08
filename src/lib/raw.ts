import { sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { SQLiteInsertValue, SQLiteTable } from 'drizzle-orm/sqlite-core';
import {
  type InsertRawLog,
  type InsertRawMetric,
  type InsertRawSpan,
  type InsertRawSpanEvent,
  type InsertRawSpanLink,
  rawLogAttributes,
  rawLogs,
  rawMetricAttributes,
  rawMetrics,
  rawSpanAttributes,
  rawSpanEventAttributes,
  rawSpanEvents,
  rawSpanLinkAttributes,
  rawSpanLinks,
  rawSpans,
} from '../db/schema';
import { chunkForInsert } from './d1';
import type { OtlpAttribute } from './otlp';

export type RawAttribute = {
  key: string;
  idx: number;
  valueType: string | null;
  value: string | null;
};

export type RawLogRecord = {
  log: Omit<InsertRawLog, 'id'>;
  attributes: RawAttribute[];
};

export type RawMetricRecord = {
  metric: Omit<InsertRawMetric, 'id'>;
  attributes: RawAttribute[];
};

export type RawSpanRecord = {
  span: Omit<InsertRawSpan, 'id'>;
  attributes: RawAttribute[];
  events: {
    event: Omit<InsertRawSpanEvent, 'rawSpanId'>;
    attributes: RawAttribute[];
  }[];
  links: {
    link: Omit<InsertRawSpanLink, 'rawSpanId'>;
    attributes: RawAttribute[];
  }[];
};

type AnyValue = OtlpAttribute['value'];

function valueEntry(value: AnyValue): [string | null, unknown] {
  const entry = Object.entries(value).find(([, v]) => v !== undefined);
  return entry ?? [null, undefined];
}

function valueText(value: unknown): string | null {
  if (value === undefined) {
    return null;
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function flattenAttributes(
  attributes: OtlpAttribute[] | undefined,
): RawAttribute[] {
  return (attributes ?? []).flatMap(({ key, value }) => {
    const [valueType, inner] = valueEntry(value);
    if (valueType !== 'arrayValue') {
      return [{ key, idx: 0, valueType, value: valueText(inner) }];
    }
    const elements = value.arrayValue?.values ?? [];
    if (elements.length === 0) {
      return [{ key, idx: 0, valueType, value: null }];
    }
    return elements.map((element, idx) => ({
      key,
      idx,
      valueType,
      value: valueText(valueEntry(element)[1]),
    }));
  });
}

export function nowUnixNano(): string {
  return (BigInt(Date.now()) * 1_000_000n).toString();
}

function insertAll<T extends SQLiteTable>(
  db: DrizzleD1Database,
  table: T,
  rows: SQLiteInsertValue<T>[],
): BatchItem<'sqlite'>[] {
  return chunkForInsert(table, rows).map((chunk) =>
    db.insert(table).values(chunk).onConflictDoNothing(),
  );
}

export function rawLogStatements(
  db: DrizzleD1Database,
  records: RawLogRecord[],
): BatchItem<'sqlite'>[] {
  const rawLogId = sql<number>`(SELECT MAX(${rawLogs.id}) FROM ${rawLogs})`;
  return records.flatMap(({ log, attributes }) => [
    db.insert(rawLogs).values(log),
    ...insertAll(
      db,
      rawLogAttributes,
      attributes.map((a) => ({ ...a, rawLogId })),
    ),
  ]);
}

export function rawMetricStatements(
  db: DrizzleD1Database,
  records: RawMetricRecord[],
): BatchItem<'sqlite'>[] {
  const rawMetricId = sql<number>`(SELECT MAX(${rawMetrics.id}) FROM ${rawMetrics})`;
  return records.flatMap(({ metric, attributes }) => [
    db.insert(rawMetrics).values(metric),
    ...insertAll(
      db,
      rawMetricAttributes,
      attributes.map((a) => ({ ...a, rawMetricId })),
    ),
  ]);
}

export function rawSpanStatements(
  db: DrizzleD1Database,
  records: RawSpanRecord[],
): BatchItem<'sqlite'>[] {
  const rawSpanId = sql<number>`(SELECT MAX(${rawSpans.id}) FROM ${rawSpans})`;
  return records.flatMap(({ span, attributes, events, links }) => [
    db.insert(rawSpans).values(span),
    ...insertAll(
      db,
      rawSpanAttributes,
      attributes.map((a) => ({ ...a, rawSpanId })),
    ),
    ...insertAll(
      db,
      rawSpanEvents,
      events.map(({ event }) => ({ ...event, rawSpanId })),
    ),
    ...insertAll(
      db,
      rawSpanEventAttributes,
      events.flatMap(({ event, attributes: eventAttributes }) =>
        eventAttributes.map((a) => ({ ...a, rawSpanId, seq: event.seq })),
      ),
    ),
    ...insertAll(
      db,
      rawSpanLinks,
      links.map(({ link }) => ({ ...link, rawSpanId })),
    ),
    ...insertAll(
      db,
      rawSpanLinkAttributes,
      links.flatMap(({ link, attributes: linkAttributes }) =>
        linkAttributes.map((a) => ({ ...a, rawSpanId, seq: link.seq })),
      ),
    ),
  ]);
}
