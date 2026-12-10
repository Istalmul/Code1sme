import type { Config, Env } from './env.js';
import type { Repo } from './db/repo.js';
import { decryptSecret } from './lib/crypto.js';
import { log, mask } from './lib/log.js';
import { generateReply, UNREADABLE_TEXT } from './ai/responder.js';
import type { Graph } from './whatsapp/graph.js';
import type { IncomingMessage } from './whatsapp/parse.js';

export interface InboxDeps {
  env: Env;
  config: Config;
  repo: Repo;
  graph: Graph;
}

/**
 * webhook → channel lookup → contact/conversation → store → AI reply (or leave for a person).
 * Messages of one delivery are handled in order; duplicates are dropped by message id.
 */
export async function handleInbound(d: InboxDeps, messages: IncomingMessage[], receivedAt = Date.now()): Promise<void> {
  for (const m of messages) {
    try {
      if (!(await d.repo.markProcessed(m.id))) continue;
      await handleOne(d, m, receivedAt);
    } catch (err) {
      log.error({ err: (err as Error).message }, 'Inbound message failed');
    }
  }
}

async function handleOne(d: InboxDeps, m: IncomingMessage, receivedAt: number) {
  const { repo } = d;
  const channel = await repo.getChannelByPhoneNumberId(m.phoneNumberId);
  if (!channel) {
    log.warn({ phoneNumberId: m.phoneNumberId }, 'Message for an unknown phone number; ignored');
    return;
  }
  const workspace = (await repo.getWorkspace(channel.workspaceId))!;
  const contact = await repo.upsertContact(workspace.id, channel.id, m.from, m.profileName);

  // A resolved conversation stays closed; the customer's next message opens a new one.
  let conv = await repo.latestConversationForContact(contact.id);
  if (!conv || conv.status === 'resolved') conv = await repo.createConversation(workspace.id, channel.id, contact.id);

  await repo.addMessage({
    conversationId: conv.id,
    workspaceId: workspace.id,
    direction: 'in',
    sender: 'customer',
    waMessageId: m.id,
    body: m.text ?? `[${m.type}]`,
  });

  if (!workspace.aiEnabled || conv.aiPaused) return; // a person is handling it

  const token = await decryptSecret(channel.accessTokenEnc, d.config.ENCRYPTION_KEY);
  await d.graph.markReadWithTyping(token, m.phoneNumberId, m.id);

  let text: string;
  let handoff = false;
  if (!m.text) {
    text = UNREADABLE_TEXT;
  } else {
    const history = await repo.listMessages(conv.id, 12);
    try {
      const reply = await generateReply(d, workspace, m.text, history, contact.name || m.profileName);
      text = reply.text;
      handoff = reply.handoff;
    } catch (err) {
      log.error({ workspaceId: workspace.id, err: (err as Error).message }, 'AI reply failed; handing off');
      text = "Thanks for your message! A member of our team will reply here shortly.";
      handoff = true;
    }
  }

  if (handoff) {
    await repo.updateConversation(conv.id, { status: 'escalated', aiPaused: true, wasEscalated: true });
    if (m.text) await repo.addGap(workspace.id, conv.id, m.text);
  }

  try {
    const waId = await d.graph.sendText(token, m.phoneNumberId, m.from, text);
    await repo.addMessage({
      conversationId: conv.id,
      workspaceId: workspace.id,
      direction: 'out',
      sender: 'ai',
      waMessageId: waId,
      body: text,
      responseMs: Date.now() - receivedAt,
    });
  } catch (err) {
    log.error({ to: mask(m.from), err: (err as Error).message }, 'Sending AI reply failed');
    await repo.addMessage({ conversationId: conv.id, workspaceId: workspace.id, direction: 'out', sender: 'ai', waMessageId: null, body: text, status: 'failed' });
    await repo.updateConversation(conv.id, { status: 'escalated', aiPaused: true, wasEscalated: true });
  }
}
