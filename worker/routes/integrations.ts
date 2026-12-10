import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { encryptSecret, randomToken, sha256Hex } from '../lib/crypto.js';
import { log } from '../lib/log.js';
import { HttpError, jsonBody } from '../lib/validate.js';
import { GraphError } from '../whatsapp/graph.js';
import type { AppEnv } from '../types.js';

const digits = z.string().trim().regex(/^\d{5,30}$/, 'Must be a numeric Meta ID');

const SignupResult = z.object({
  code: z.string().min(10).max(2000),
  event: z.string().max(80).default('FINISH'),
  wabaId: digits,
  phoneNumberId: digits.optional(),
  businessId: digits.optional(),
});
export type SignupResult = z.infer<typeof SignupResult>;

const Manual = z.object({
  accessToken: z.string().trim().min(20, 'Paste the full access token').max(2000),
  phoneNumberId: digits,
  wabaId: digits.optional().or(z.literal('').transform(() => undefined)),
});

const embeddedSignupReady = (c: Context<AppEnv>) => !!(c.var.config.META_APP_ID && c.var.config.META_CONFIG_ID && c.var.config.META_APP_SECRET);

const graphMessage = (err: unknown) => (err instanceof GraphError ? err.message.replace(/^Graph API \d+: /, '') : 'Meta did not respond');

/**
 * Finishes Embedded Signup: code → business token, subscribe our app to the WABA's webhooks,
 * register the number (skipped for WhatsApp Business app "coexistence" numbers), store the channel.
 */
export async function completeEmbeddedSignup(c: Context<AppEnv>, workspaceId: string, userId: string | null, b: SignupResult) {
  const { config, graph, repo } = c.var;
  if (!embeddedSignupReady(c)) throw new HttpError(503, 'Embedded Signup is not configured on this server');
  const coexistence = b.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
  try {
    const { access_token: token } = await graph.exchangeCode(config.META_APP_ID, config.META_APP_SECRET, b.code);
    await graph.subscribeApp(token, b.wabaId);

    let phoneNumberId = b.phoneNumberId;
    if (!phoneNumberId) {
      const phones = await graph.listPhoneNumbers(token, b.wabaId);
      phoneNumberId = phones.data[0]?.id;
      if (!phoneNumberId) throw new HttpError(400, 'No phone number was shared during signup');
    }

    let pinEnc: string | null = null;
    if (!coexistence) {
      const pin = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0');
      await graph.registerPhone(token, phoneNumberId, pin);
      pinEnc = await encryptSecret(pin, config.ENCRYPTION_KEY);
    } else {
      // Coexistence: import contacts and recent chat history once (must start within 24 h).
      for (const t of ['smb_app_state_sync', 'history'] as const) {
        await graph.syncBusinessAppData(token, phoneNumberId, t).catch((e) => log.warn({ err: (e as Error).message, t }, 'Business app sync failed'));
      }
    }

    const phone = await graph.getPhoneNumber(token, phoneNumberId);
    const channelId = await repo.saveWhatsAppChannel({
      workspaceId,
      businessId: b.businessId ?? null,
      wabaId: b.wabaId,
      phoneNumberId,
      displayPhone: phone.display_phone_number ?? null,
      verifiedName: phone.verified_name ?? null,
      accessTokenEnc: await encryptSecret(token, config.ENCRYPTION_KEY),
      connectedVia: coexistence ? 'coexistence' : 'embedded_signup',
      twoStepPinEnc: pinEnc,
    });
    await repo.audit(workspaceId, userId, 'whatsapp.connected', `${phone.display_phone_number ?? phoneNumberId} via ${coexistence ? 'WhatsApp Business app' : 'Embedded Signup'}`);
    return { channelId, displayPhone: phone.display_phone_number, verifiedName: phone.verified_name };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    log.error({ workspaceId, err: (err as Error).message }, 'Embedded Signup failed');
    throw new HttpError(502, `Meta: ${graphMessage(err)}`);
  }
}

export const integrations = new Hono<AppEnv>();

integrations.get('/', async (c) => {
  const { repo, workspace, config } = c.var;
  const channels = await repo.listChannels(workspace.id);
  return c.json({
    ai: { model: config.AI_MODEL.split('/').pop(), mode: config.AI_MODE, active: workspace.aiEnabled },
    embeddedSignup: { ready: embeddedSignupReady(c), appId: config.META_APP_ID, configId: config.META_CONFIG_ID, graphVersion: config.GRAPH_API_VERSION },
    channels: channels.map((ch) => ({
      id: ch.id,
      type: ch.type,
      status: ch.status,
      displayPhone: ch.displayPhone,
      verifiedName: ch.verifiedName,
      wabaId: ch.wabaId,
      phoneNumberId: ch.phoneNumberId,
      connectedVia: ch.connectedVia,
      updatedAt: ch.updatedAt,
    })),
  });
});

integrations.post('/whatsapp/embedded-signup', async (c) => {
  const b = await jsonBody(c, SignupResult);
  return c.json(await completeEmbeddedSignup(c, c.var.workspace.id, c.var.user.id, b));
});

integrations.post('/whatsapp/manual', async (c) => {
  const b = await jsonBody(c, Manual);
  const { graph, repo, config, workspace, user } = c.var;
  let phone;
  try {
    phone = await graph.getPhoneNumber(b.accessToken, b.phoneNumberId);
  } catch (err) {
    throw new HttpError(400, `Meta rejected these details: ${graphMessage(err)}`);
  }
  if (b.wabaId) {
    await graph.subscribeApp(b.accessToken, b.wabaId).catch((e) => log.warn({ err: (e as Error).message }, 'subscribed_apps failed'));
  }
  const channelId = await repo.saveWhatsAppChannel({
    workspaceId: workspace.id,
    businessId: null,
    wabaId: b.wabaId ?? null,
    phoneNumberId: b.phoneNumberId,
    displayPhone: phone.display_phone_number ?? null,
    verifiedName: phone.verified_name ?? null,
    accessTokenEnc: await encryptSecret(b.accessToken, config.ENCRYPTION_KEY),
    connectedVia: 'manual',
  });
  await repo.audit(workspace.id, user.id, 'whatsapp.connected', `${phone.display_phone_number ?? b.phoneNumberId} via manual token`);
  return c.json({ channelId, displayPhone: phone.display_phone_number, verifiedName: phone.verified_name });
});

integrations.delete('/channels/:id', async (c) => {
  const { repo, workspace, user } = c.var;
  const ch = await repo.getChannel(c.req.param('id'));
  if (!ch || ch.workspaceId !== workspace.id) throw new HttpError(404, 'Channel not found');
  await repo.disconnectChannel(workspace.id, ch.id);
  await repo.audit(workspace.id, user.id, 'whatsapp.disconnected', ch.displayPhone ?? ch.phoneNumberId ?? '');
  return c.json({ ok: true });
});

/** "Only have this phone here?": a 15-minute, single-use link to finish signup on another device. */
integrations.post('/whatsapp/connect-link', async (c) => {
  const { repo, workspace, user } = c.var;
  if (!embeddedSignupReady(c)) throw new HttpError(503, 'Embedded Signup is not configured on this server');
  const token = randomToken();
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
  await repo.createConnectLink(await sha256Hex(token), workspace.id, user.id, expiresAt);
  await repo.audit(workspace.id, user.id, 'whatsapp.connect_link_created', 'expires in 15 minutes');
  return c.json({ url: `${new URL(c.req.url).origin}/connect/${token}`, expiresAt });
});

// ---- public (token-authenticated) endpoints used by the other device ----
export const connectLinks = new Hono<AppEnv>();

async function loadLink(c: Context<AppEnv>) {
  const token = c.req.param('token') ?? '';
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new HttpError(404, 'This link is invalid');
  const hash = await sha256Hex(token);
  const link = await c.var.repo.getConnectLink(hash);
  if (!link || link.used_at || link.expires_at < new Date().toISOString()) throw new HttpError(410, 'This link has expired or was already used');
  return { hash, link };
}

connectLinks.get('/:token', async (c) => {
  const { link } = await loadLink(c);
  const ws = await c.var.repo.getWorkspace(link.workspace_id);
  const cfg = c.var.config;
  return c.json({ workspaceName: ws?.name, appId: cfg.META_APP_ID, configId: cfg.META_CONFIG_ID, graphVersion: cfg.GRAPH_API_VERSION, expiresAt: link.expires_at });
});

connectLinks.post('/:token/complete', async (c) => {
  const { hash, link } = await loadLink(c);
  const b = await jsonBody(c, SignupResult);
  if (!(await c.var.repo.useConnectLink(hash))) throw new HttpError(410, 'This link was already used');
  return c.json(await completeEmbeddedSignup(c, link.workspace_id, link.created_by, b));
});
