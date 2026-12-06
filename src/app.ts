import { Hono } from 'hono';
import { loadConfig, type Config, type Env } from './config.js';
import { createRepo, type Repo } from './db/repo.js';
import { log } from './log.js';
import { createRouter, type Router } from './router.js';
import { admin } from './routes/admin.js';
import { webhook } from './routes/webhook.js';
import { createWhatsAppClient } from './whatsapp/client.js';

export type AppEnv = {
  Bindings: Env;
  Variables: { config: Config; repo: Repo; router: Router };
};

export function createApp(overrides: { fetchImpl?: typeof fetch } = {}) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    const config = loadConfig(c.env);
    const repo = createRepo(c.env.DB);
    const wa = createWhatsAppClient({ dryRun: config.DRY_RUN, log, fetchImpl: overrides.fetchImpl });
    c.set('config', config);
    c.set('repo', repo);
    c.set('router', createRouter({ config, repo, wa, log }));
    await next();
  });

  // Refuse to serve an open admin in production.
  app.use('/admin/*', async (c, next) => {
    if (c.var.config.ENVIRONMENT === 'production' && !c.var.config.ADMIN_PASSWORD) {
      return c.text('ADMIN_PASSWORD is not set. Run: npx wrangler secret put ADMIN_PASSWORD', 503);
    }
    await next();
  });

  app.get('/healthz', (c) => c.json({ ok: true }));
  app.get('/', (c) => c.redirect('/admin'));
  app.route('/webhook', webhook);
  app.route('/admin', admin);

  app.onError((err, c) => {
    log.error({ path: new URL(c.req.url).pathname, err: err.message }, 'Unhandled error');
    return c.text('Internal error', 500);
  });

  return app;
}
