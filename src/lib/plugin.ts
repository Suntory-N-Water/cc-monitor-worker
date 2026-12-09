import { inArray } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { type InsertPlugin, plugins } from '../db/schema';
import { chunk } from './array';
import { MAX_BOUND_PARAMS, chunkForInsert } from './d1';
import { ATTR, type OtlpAttribute, extractAttrString } from './otlp';

export type PluginIds = Map<string, number>;

export async function resolvePluginIds(
  db: DrizzleD1Database,
  attrsList: (OtlpAttribute[] | undefined)[],
): Promise<PluginIds> {
  const pluginsByName = new Map<string, InsertPlugin>();
  for (const attrs of attrsList) {
    const pluginName = extractAttrString(attrs, ATTR.PLUGIN_NAME);
    if (pluginName && !pluginsByName.has(pluginName)) {
      pluginsByName.set(pluginName, {
        pluginName,
        marketplaceName: extractAttrString(attrs, ATTR.MARKETPLACE_NAME),
      });
    }
  }
  if (pluginsByName.size === 0) {
    return new Map();
  }

  const names = [...pluginsByName.keys()];
  const inserts = chunkForInsert(plugins, [...pluginsByName.values()]).map(
    (rows) => db.insert(plugins).values(rows).onConflictDoNothing(),
  );
  const selects = chunk(names, MAX_BOUND_PARAMS).map((nameChunk) =>
    db
      .select({ id: plugins.id, pluginName: plugins.pluginName })
      .from(plugins)
      .where(inArray(plugins.pluginName, nameChunk)),
  );
  const [first, ...rest] = [...inserts, ...selects];
  if (!first) {
    return new Map();
  }
  const results = await db.batch([first, ...rest]);

  const ids: PluginIds = new Map();
  for (const rows of results.slice(inserts.length) as {
    id: number;
    pluginName: string;
  }[][]) {
    for (const { id, pluginName } of rows) {
      ids.set(pluginName, id);
    }
  }
  for (const name of names) {
    if (!ids.has(name)) {
      throw new Error(`plugin not found after upsert: ${name}`);
    }
  }
  return ids;
}

export function pluginIdFromAttrs(
  ids: PluginIds,
  attrs: OtlpAttribute[] | undefined,
): number | null {
  const pluginName = extractAttrString(attrs, ATTR.PLUGIN_NAME);
  return pluginName ? (ids.get(pluginName) ?? null) : null;
}
