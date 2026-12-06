import { z } from 'zod';

/** Bindings and vars/secrets from wrangler.jsonc, .dev.vars or `wrangler secret put`. */
export interface Env {
  DB: D1Database;
  VERIFY_TOKEN?: string;
  WHATSAPP_TOKEN?: string;
  PHONE_NUMBER_ID?: string;
  BUSINESS_ACCOUNT_ID?: string;
  GRAPH_API_VERSION?: string;
  APP_SECRET?: string;
  ADMIN_PASSWORD?: string;
  DRY_RUN?: string;
  ENVIRONMENT?: string;
}

const ConfigSchema = z.object({
  ENVIRONMENT: z.string().default('development'),
  VERIFY_TOKEN: z.string().default(''),
  WHATSAPP_TOKEN: z.string().default(''),
  PHONE_NUMBER_ID: z.string().default(''),
  BUSINESS_ACCOUNT_ID: z.string().default(''),
  GRAPH_API_VERSION: z.string().regex(/^v\d+\.\d+$/, 'must look like v21.0').default('v21.0'),
  APP_SECRET: z.string().default(''),
  ADMIN_PASSWORD: z.string().default(''),
  DRY_RUN: z
    .string()
    .default('0')
    .transform((v) => v === '1' || v.toLowerCase() === 'true'),
});

export type Config = z.infer<typeof ConfigSchema>;

const cache = new WeakMap<object, Config>();

export function loadConfig(env: Env): Config {
  const hit = cache.get(env);
  if (hit) return hit;
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid configuration: ${z.prettifyError(parsed.error)}`);
  cache.set(env, parsed.data);
  return parsed.data;
}
