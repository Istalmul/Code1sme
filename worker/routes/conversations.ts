import { Hono } from 'hono';
import { z } from 'zod';
import { decryptSecret } from '../lib/crypto.js';
import { HttpError, jsonBody } from '../lib/validate.js';
import type { AppEnv } from '../types.js';

export const conversations = new Hono<AppEnv>();

conversations.get('/', async (c) => {
  const status = c.req.query('status');
  const q = (c.req.query('q') ?? '').trim().slice(0, 100);
  const before = c.req.query('before');
  const list = await c.var.repo.listConversations(c.var.workspace.id, {
    status, q: q || undefined, limit: 50, before: before && /^\d{4}-/.test(before) ? before : undefined,
  });
  return c.json({ conversations: list });
});

conversations.get('/:id', async (c) => {
  const { repo, workspace } = c.var;
  const conv = await repo.getConversation(workspace.id, c.req.param('id'));
  if (!conv) throw new HttpError(404, 'Conversation not found');
  if (conv.unread) await repo.updateConversation(conv.id, { unread: 0 });
  const messages = await repo.listMessages(conv.id);
  const windowOpen = !!conv.lastCustomerAt && Date.now() - Date.parse(conv.lastCustomerAt) < 24 * 3600_000;
  return c.json({ conversation: { ...conv, unread: 0 }, messages, windowOpen });
});

const Reply = z.object({ text: z.string().trim().min(1, 'Type a message').max(4096) });

/** A person replies from the inbox. This takes over the conversation (the AI pauses). */
conversations.post('/:id/messages', async (c) => {
  const { repo, workspace, user, graph, config } = c.var;
  const conv = await repo.getConversation(workspace.id, c.req.param('id'));
  if (!conv) throw new HttpError(404, 'Conversation not found');
  const { text } = await jsonBody(c, Reply);
  // WhatsApp only allows free-form replies within 24 hours of the customer's last message.
  if (!conv.lastCustomerAt || Date.now() - Date.parse(conv.lastCustomerAt) >= 24 * 3600_000) {
    throw new HttpError(409, "It's been more than 24 hours since this customer's last message, so WhatsApp only allows approved template messages.");
  }
  const channel = await repo.getChannel(conv.channelId);
  if (!channel || channel.status !== 'connected') throw new HttpError(409, 'This WhatsApp number is no longer connected');
  const token = await decryptSecret(channel.accessTokenEnc, config.ENCRYPTION_KEY);
  let waId: string | null;
  try {
    waId = await graph.sendText(token, channel.phoneNumberId!, conv.contactWaId!, text);
  } catch (err) {
    throw new HttpError(502, `WhatsApp didn't accept the message: ${(err as Error).message}`);
  }
  await repo.addMessage({ conversationId: conv.id, workspaceId: workspace.id, direction: 'out', sender: 'agent', waMessageId: waId, body: text });
  if (!conv.aiPaused || conv.status !== 'open') await repo.updateConversation(conv.id, { aiPaused: true, status: conv.status === 'resolved' ? 'open' : conv.status });
  void user;
  return c.json({ ok: true }, 201);
});

const Patch = z.object({
  aiPaused: z.boolean().optional(),
  status: z.enum(['open', 'resolved']).optional(),
});

conversations.patch('/:id', async (c) => {
  const { repo, workspace } = c.var;
  const conv = await repo.getConversation(workspace.id, c.req.param('id'));
  if (!conv) throw new HttpError(404, 'Conversation not found');
  const b = await jsonBody(c, Patch);
  await repo.updateConversation(conv.id, {
    ...(b.aiPaused !== undefined ? { aiPaused: b.aiPaused } : {}),
    // Handing back to the AI clears the escalation.
    ...(b.aiPaused === false && conv.status === 'escalated' ? { status: 'open' } : {}),
    ...(b.status === 'resolved' ? { status: 'resolved', resolvedAt: new Date().toISOString() } : {}),
    ...(b.status === 'open' ? { status: 'open', resolvedAt: null } : {}),
  });
  return c.json({ conversation: await repo.getConversation(workspace.id, conv.id) });
});
