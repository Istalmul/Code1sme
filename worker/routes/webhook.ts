import { Hono } from 'hono';
import { z } from 'zod';
import { safeEqual, verifySignature } from '../lib/crypto.js';
import { log } from '../lib/log.js';
import { handleInbound } from '../inbox.js';
import { parseWebhook } from '../whatsapp/parse.js';
import type { AppEnv } from '../types.js';

const VerifyQuery = z.object({
  'hub.mode': z.string().max(64),
  'hub.verify_token': z.string().max(512),
  'hub.challenge': z.string().max(512),
});

const Envelope = z.object({ object: z.string(), entry: z.array(z.unknown()) }).loose();

export const webhook = new Hono<AppEnv>();

// Meta calls this once when you save the callback URL in the app dashboard.
webhook.get('/', async (c) => {
  const q = VerifyQuery.safeParse(c.req.query());
  if (!q.success) return c.text('Bad request', 400);
  const expected = c.var.config.VERIFY_TOKEN;
  if (q.data['hub.mode'] === 'subscribe' && expected && (await safeEqual(q.data['hub.verify_token'], expected))) {
    return c.text(q.data['hub.challenge']); // echoed back verbatim as plain text
  }
  log.warn({}, 'Webhook verification failed');
  return c.text('Forbidden', 403);
});

// One webhook for the whole app: messages for every connected business arrive here
// and are routed by phone_number_id.
webhook.post('/', async (c) => {
  const receivedAt = Date.now();
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength > 1_048_576) return c.body(null, 413);
  const secret = c.var.config.META_APP_SECRET;
  if (secret && !(await verifySignature(raw, c.req.header('x-hub-signature-256'), secret))) {
    log.warn({}, 'Webhook signature check failed');
    return c.body(null, 401);
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return c.body(null, 400);
  }
  if (!Envelope.safeParse(json).success) return c.body(null, 400);

  const messages = parseWebhook(json);
  // Answer 200 at once (Meta retries slow webhooks); replies continue in waitUntil.
  if (messages.length) {
    c.executionCtx.waitUntil(handleInbound({ env: c.env, config: c.var.config, repo: c.var.repo, graph: c.var.graph }, messages, receivedAt));
  }
  return c.body(null, 200);
});
