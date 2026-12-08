import { drizzle } from 'drizzle-orm/d1';
import { lt } from 'drizzle-orm';
import app from './app';
import { rawLogs, rawMetrics, rawSpans } from './db/schema';

export default {
  fetch: app.fetch,
  async scheduled(_event, env) {
    const db = drizzle(env.claude_code_analytics_db);
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    await Promise.all([
      db.delete(rawLogs).where(lt(rawLogs.timestamp, cutoff)),
      db.delete(rawMetrics).where(lt(rawMetrics.timestamp, cutoff)),
      db.delete(rawSpans).where(lt(rawSpans.timestamp, cutoff)),
    ]);
  },
} satisfies ExportedHandler<CloudflareBindings>;
