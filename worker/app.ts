import { Hono } from 'hono';
import { loadConfig } from './env.js';
import { createRepo } from './db/repo.js';
import { requireAppHeader, requireAuth } from './lib/auth.js';
import { log } from './lib/log.js';
import { HttpError } from './lib/validate.js';
import { auth } from './routes/auth.js';
import { conversations } from './routes/conversations.js';
import { insights } from './routes/insights.js';
import { connectLinks, integrations } from './routes/integrations.js';
import { knowledge } from './routes/knowledge.js';
import { webhook } from './routes/webhook.js';
import { createGraph } from './whatsapp/graph.js';
import type { AppEnv } from './types.js';

export function createApp(overrides: { fetchImpl?: typeof fetch } = {}) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    const config = loadConfig(c.env);
    c.set('config', config);
    c.set('repo', createRepo(c.env.DB));
    c.set('graph', createGraph({ version: config.GRAPH_API_VERSION, dryRun: config.DRY_RUN, fetchImpl: overrides.fetchImpl }));
    await next();
  });

  app.route('/webhook', webhook);

  const api = new Hono<AppEnv>();
  api.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  api.use('*', requireAppHeader);
  api.get('/health', (c) => c.json({ ok: true }));
  api.get('/config', (c) => c.json({ appName: c.var.config.APP_NAME }));
  api.route('/auth', auth);
  api.route('/connect', connectLinks);
  for (const [path, router] of [
    ['/integrations', integrations],
    ['/knowledge', knowledge],
    ['/conversations', conversations],
    ['/', insights],
  ] as const) {
    const guarded = new Hono<AppEnv>();
    guarded.use('*', requireAuth);
    guarded.route('/', router);
    api.route(path, guarded);
  }
  api.all('*', (c) => c.json({ error: 'Not found' }, 404));
  app.route('/api', api);

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message, fields: err.fields }, err.status as any);
    log.error({ path: new URL(c.req.url).pathname, err: err.message }, 'Unhandled error');
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
  });

  // Anything else is the web app (served from static assets in production).
  app.all('*', (c) => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.text('Not found', 404)));
  return app;
}
