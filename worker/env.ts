import { z } from 'zod';

export interface Env {
  DB: D1Database;
  AI: Ai;
  VECTORIZE?: VectorizeIndex;
  FILES: R2Bucket;
  ASSETS?: Fetcher;
  // vars
  APP_NAME?: string;
  ENVIRONMENT?: string;
  GRAPH_API_VERSION?: string;
  META_APP_ID?: string;
  META_CONFIG_ID?: string;
  AI_MODEL?: string;
  EMBEDDING_MODEL?: string;
  AI_MODE?: string;
  DRY_RUN?: string;
  // secrets
  META_APP_SECRET?: string;
  VERIFY_TOKEN?: string;
  ENCRYPTION_KEY?: string;
}

const ConfigSchema = z.object({
  APP_NAME: z.string().default('Orderline'),
  ENVIRONMENT: z.string().default('development'),
  GRAPH_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v26.0'),
  META_APP_ID: z.string().default(''),
  META_CONFIG_ID: z.string().default(''),
  META_APP_SECRET: z.string().default(''),
  VERIFY_TOKEN: z.string().default(''),
  ENCRYPTION_KEY: z.string().default(''),
  AI_MODEL: z.string().default('@cf/meta/llama-3.3-70b-instruct-fp8-fast'),
  EMBEDDING_MODEL: z.string().default('@cf/baai/bge-base-en-v1.5'),
  // "mock" answers from the knowledge base without calling Workers AI (local dev and tests).
  AI_MODE: z.enum(['workers-ai', 'mock']).default('workers-ai'),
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
  if (parsed.data.ENVIRONMENT === 'production') {
    const missing = (['ENCRYPTION_KEY', 'VERIFY_TOKEN', 'META_APP_SECRET'] as const).filter((k) => !parsed.data[k]);
    if (missing.length) throw new Error(`Missing secrets: ${missing.join(', ')}`);
  }
  cache.set(env, parsed.data);
  return parsed.data;
}
