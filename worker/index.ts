import { createApp } from './app.js';
import { ingestDocument } from './ai/knowledge.js';
import { createRepo } from './db/repo.js';
import { loadConfig, type Env } from './env.js';

const app = createApp();

export default {
  fetch: app.fetch,

  // Every 15 minutes (wrangler.jsonc "triggers").
  async scheduled(_event, env, ctx) {
    const config = loadConfig(env);
    const repo = createRepo(env.DB);
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    // AI-handled conversations with no activity for 24 h count as resolved.
    await repo.autoResolveIdle(ago(24 * 3600_000));
    // Retry documents whose processing was cut off, then give up after 3 attempts.
    for (const doc of await repo.stalledDocuments(ago(5 * 60_000))) {
      ctx.waitUntil(ingestDocument({ env, config, repo }, doc.id));
    }
    await repo.failStalledDocuments(ago(5 * 60_000));
    await repo.pruneProcessed(ago(7 * 86_400_000));
  },
} satisfies ExportedHandler<Env>;
