import { Hono } from 'hono';
import { z } from 'zod';
import { safeEqual, verifySignature } from '../crypto.js';
import { log } from '../log.js';
import { parseWebhook } from '../whatsapp/parse.js';
import type { WebhookPayload } from '../whatsapp/types.js';
import type { AppEnv } from '../app.js';

const VerifyQuery = z.object({
  'hub.mode': z.string().max(64),
  'hub.verify_token': z.string().max(512),
  'hub.challenge': z.string().max(512),
});

// Loose envelope check; message-level fields are checked defensively in parseWebhook.
const WebhookBody = z
  .object({
    object: z.string(),
    entry: z.array(z.object({ changes: z.array(z.object({ field: z.string().optional() }).loose()).optional() }).loose()),
  })
  .loose();

export const webhook = new Hono<AppEnv>();

// Meta calls this once when you save the webhook URL in the app dashboard.
webhook.get('/', async (c) => {
  const q = VerifyQuery.safeParse(c.req.query());
  if (!q.success) return c.text('Bad request', 400);
  const expected = (await c.var.repo.getSettings()).verifyToken || c.var.config.VERIFY_TOKEN;
  if (q.data['hub.mode'] === 'subscribe' && expected && (await safeEqual(q.data['hub.verify_token'], expected))) {
    // The challenge must be echoed back verbatim as plain text, not JSON.
    return c.text(q.data['hub.challenge']);
  }
  log.warn({}, 'Webhook verification failed');
  return c.text('Forbidden', 403);
});

webhook.post('/', async (c) => {
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength > 1_048_576) return c.body(null, 413);

  const secret = c.var.config.APP_SECRET;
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
  const body = WebhookBody.safeParse(json);
  if (!body.success) return c.body(null, 400);

  const messages = parseWebhook(body.data as WebhookPayload);
  // Acknowledge fast: Meta retries (and eventually disables the webhook) if we don't
  // answer 200 within a few seconds. waitUntil keeps the Worker alive to send replies.
  if (messages.length) c.executionCtx.waitUntil(c.var.router.handleAll(messages));
  return c.body(null, 200);
});
