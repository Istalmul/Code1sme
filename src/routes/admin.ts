import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { safeEqual } from '../crypto.js';
import { log } from '../log.js';
import { parseFlow } from '../flow/schema.js';
import { adminJs, botEditPage, botsPage, settingsPage } from '../admin/views.js';
import type { AppEnv } from '../app.js';
const optionalId = z
  .string()
  .trim()
  .max(64)
  .regex(/^\d*$/, 'must contain digits only')
  .optional()
  .transform((v) => v || null);
const secret = z.string().trim().max(1024).optional().default('');
const checkbox = z.literal('1').optional();

const SettingsForm = z.object({
  accessToken: secret,
  clearAccessToken: checkbox,
  phoneNumberId: optionalId,
  businessAccountId: optionalId,
  verifyToken: secret,
});

const BotFormSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(100),
  flowJson: z.string().max(200_000, 'flow JSON too large'),
  phoneNumberId: optionalId,
  accessToken: secret,
  clearAccessToken: checkbox,
});

const IdParam = z.object({ id: z.coerce.number().int().positive() });

const zodErrors = (e: z.ZodError) => e.issues.map((i) => `${i.path.join('.') || 'form'}: ${i.message}`);

export const DEFAULT_FLOW = JSON.stringify(
  {
    start: 'welcome',
    invalidText: "Sorry, I didn't get that. Please pick an option.",
    nodes: {
      welcome: { type: 'message', text: 'Hi! 👋', next: 'menu' },
      menu: {
        type: 'menu',
        text: 'How can I help?',
        options: [
          { id: 'info', title: 'Info', next: 'info' },
          { id: 'bye', title: 'Done', next: 'bye' },
        ],
      },
      info: { type: 'message', text: 'We are open 9–5, Mon–Fri.', next: 'menu' },
      bye: { type: 'end', text: 'Thanks, bye!' },
    },
  },
  null,
  2,
);

export const admin = new Hono<AppEnv>();

admin.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");

  const password = c.var.config.ADMIN_PASSWORD;
  if (password && !(await checkBasicAuth(c.req.header('authorization'), password))) {
    c.header('WWW-Authenticate', 'Basic realm="admin", charset="UTF-8"');
    return c.text('Authentication required', 401);
  }
  // CSRF guard: browsers send Origin on form POSTs; it must match our own host.
  if (c.req.method === 'POST') {
    const origin = c.req.header('origin') ?? c.req.header('referer');
    if (origin && safeHost(origin) !== new URL(c.req.url).host) return c.text('Cross-origin request blocked', 403);
  }
  await next();
});

admin.get('/app.js', (c) => c.body(adminJs, 200, { 'Content-Type': 'application/javascript' }));

admin.get('/', async (c) => c.html(botsPage(await c.var.repo.listBots(), flashFrom(c))));

admin.get('/settings', async (c) =>
  c.html(settingsPage(await c.var.repo.getSettings(), { flash: flashFrom(c), webhookUrl: webhookUrl(c) })),
);

admin.post('/settings', async (c) => {
  const repo = c.var.repo;
  const parsed = SettingsForm.safeParse(await formBody(c));
  const current = await repo.getSettings();
  if (!parsed.success) {
    return c.html(settingsPage(current, { errors: zodErrors(parsed.error), webhookUrl: webhookUrl(c) }), 400);
  }
  const f = parsed.data;
  await repo.saveSettings({
    accessToken: f.clearAccessToken ? null : f.accessToken || current.accessToken,
    phoneNumberId: f.phoneNumberId,
    businessAccountId: f.businessAccountId,
    verifyToken: f.verifyToken || current.verifyToken,
  });
  log.info({}, 'Settings updated'); // never log the values
  return c.redirect('/admin/settings?flash=saved', 303);
});

admin.get('/bots/new', (c) =>
  c.html(botEditPage({ bot: null, form: { name: '', flowJson: DEFAULT_FLOW, phoneNumberId: '', hasToken: null } })),
);

admin.post('/bots', async (c) => {
  const raw = await formBody(c);
  const parsed = BotFormSchema.safeParse(raw);
  const errors = parsed.success ? flowErrors(parsed.data.flowJson) : zodErrors(parsed.error);
  if (!parsed.success || errors.length) {
    const form = { name: raw.name ?? '', flowJson: raw.flowJson ?? '', phoneNumberId: raw.phoneNumberId ?? '', hasToken: null };
    return c.html(botEditPage({ bot: null, form, errors }), 400);
  }
  const f = parsed.data;
  const id = await c.var.repo.createBot({
    name: f.name,
    flowJson: prettify(f.flowJson),
    isActive: true,
    phoneNumberId: f.phoneNumberId,
    accessToken: f.accessToken || null,
  });
  return c.redirect(`/admin/bots/${id}?flash=created`, 303);
});

async function loadBot(c: Context<AppEnv>) {
  const p = IdParam.safeParse({ id: c.req.param('id') });
  return p.success ? c.var.repo.getBot(p.data.id) : null;
}

admin.get('/bots/:id', async (c) => {
  const bot = await loadBot(c);
  if (!bot) return c.text('Bot not found', 404);
  return c.html(
    botEditPage({
      bot,
      form: { name: bot.name, flowJson: bot.flowJson, phoneNumberId: bot.phoneNumberId ?? '', hasToken: bot.accessToken },
      flash: flashFrom(c),
      messages: await c.var.repo.recentMessages(bot.id, 50),
    }),
  );
});

admin.post('/bots/:id', async (c) => {
  const repo = c.var.repo;
  const bot = await loadBot(c);
  if (!bot) return c.text('Bot not found', 404);
  const raw = await formBody(c);
  const parsed = BotFormSchema.safeParse(raw);
  const errors = parsed.success ? flowErrors(parsed.data.flowJson) : zodErrors(parsed.error);
  if (!parsed.success || errors.length) {
    const form = { name: raw.name ?? '', flowJson: raw.flowJson ?? '', phoneNumberId: raw.phoneNumberId ?? '', hasToken: bot.accessToken };
    return c.html(botEditPage({ bot, form, errors, messages: await repo.recentMessages(bot.id, 50) }), 400);
  }
  const f = parsed.data;
  await repo.updateBot(bot.id, {
    name: f.name,
    flowJson: prettify(f.flowJson),
    phoneNumberId: f.phoneNumberId,
    accessToken: f.clearAccessToken ? null : f.accessToken || bot.accessToken,
  });
  return c.redirect(`/admin/bots/${bot.id}?flash=saved`, 303);
});

admin.post('/bots/:id/toggle', async (c) => {
  const bot = await loadBot(c);
  if (!bot) return c.text('Bot not found', 404);
  await c.var.repo.setBotActive(bot.id, !bot.isActive);
  const referer = c.req.header('referer');
  const back = referer && safePath(referer).startsWith(`/admin/bots/${bot.id}`) ? `/admin/bots/${bot.id}` : '/admin';
  return c.redirect(`${back}?flash=${bot.isActive ? 'deactivated' : 'activated'}`, 303);
});

/** Form fields as plain strings (file uploads and repeated keys are ignored). */
async function formBody(c: Context<AppEnv>): Promise<Record<string, string>> {
  const len = Number(c.req.header('content-length') ?? 0);
  if (len > 512_000) return {};
  const body = await c.req.parseBody().catch(() => ({}));
  return Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
}

function flowErrors(json: string): string[] {
  const res = parseFlow(json);
  return res.ok ? [] : res.errors.map((e) => `flow ${e}`);
}

const prettify = (json: string) => JSON.stringify(JSON.parse(json), null, 2);

const FLASH: Record<string, string> = {
  saved: 'Saved.',
  created: 'Bot created and activated.',
  activated: 'Bot activated.',
  deactivated: 'Bot deactivated.',
};
const flashFrom = (c: Context<AppEnv>) => FLASH[c.req.query('flash') ?? ''];

const webhookUrl = (c: Context<AppEnv>) => `${new URL(c.req.url).origin}/webhook`;

async function checkBasicAuth(header: string | undefined, password: string): Promise<boolean> {
  if (!header?.startsWith('Basic ')) return false;
  let decoded: string;
  try {
    decoded = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6)), (ch) => ch.charCodeAt(0)));
  } catch {
    return false;
  }
  return safeEqual(decoded.slice(decoded.indexOf(':') + 1), password);
}

function safeHost(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}
