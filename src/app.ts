import { bearerAuth } from 'hono/bearer-auth';
import { timingSafeEqual } from 'hono/utils/buffer';
import { type Env, factory } from './lib/factory';
import { logsRoute } from './routes/logs';
import { metricsRoute } from './routes/metrics';
import { tracesRoute } from './routes/traces';

const v1 = factory
  .createApp()
  .use(
    bearerAuth<Env>({
      verifyToken: (token, c) =>
        timingSafeEqual(token, c.env.OTEL_BEARER_TOKEN),
    }),
  )
  .route('/logs', logsRoute)
  .route('/metrics', metricsRoute)
  .route('/traces', tracesRoute);

const app = factory
  .createApp()
  .get('/', (c) => c.text('OK'))
  .route('/v1', v1);

export default app;
