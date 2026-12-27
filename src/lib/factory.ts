import { createFactory } from 'hono/factory';

export type Env = { Bindings: Cloudflare.Env };

export const factory = createFactory<Env>();
