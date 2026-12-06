import { createApp } from './app.js';
import type { Env } from './config.js';
import { createRepo } from './db/repo.js';

const app = createApp();

export default {
  fetch: app.fetch,
  // Daily cron (wrangler.jsonc "triggers"): forget webhook message ids older than 7 days.
  async scheduled(_event, env, _ctx) {
    await createRepo(env.DB).pruneProcessed(7);
  },
} satisfies ExportedHandler<Env>;
