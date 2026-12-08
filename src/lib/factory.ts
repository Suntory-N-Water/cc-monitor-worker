import { createFactory } from 'hono/factory';

export type Env = { Bindings: CloudflareBindings };

export const factory = createFactory<Env>();
