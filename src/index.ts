import { drizzle } from 'drizzle-orm/d1';
import { lt } from 'drizzle-orm';
import app from './app';
import { rawLogs, rawMetrics, rawSpans } from './db/schema';

const RETENTION_NANOS = 7n * 24n * 60n * 60n * 1_000_000_000n;

export default {
  fetch: app.fetch,
  async scheduled(_event, env) {
    const db = drizzle(env.claude_code_analytics_db);
    const cutoff = (
      BigInt(Date.now()) * 1_000_000n -
      RETENTION_NANOS
    ).toString();
    await Promise.all([
      db.delete(rawLogs).where(lt(rawLogs.timeUnixNano, cutoff)),
      db.delete(rawMetrics).where(lt(rawMetrics.timeUnixNano, cutoff)),
      db.delete(rawSpans).where(lt(rawSpans.timeUnixNano, cutoff)),
    ]);
  },
} satisfies ExportedHandler<CloudflareBindings>;
