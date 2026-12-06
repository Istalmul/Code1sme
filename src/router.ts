import type { Config } from './config.js';
import type { Bot, Repo, Settings } from './db/repo.js';
import { step } from './flow/engine.js';
import { parseFlow, type Flow } from './flow/schema.js';
import type { Logger } from './log.js';
import { mask, type Credentials, type WhatsAppClient } from './whatsapp/client.js';
import type { IncomingMessage, Outbound } from './whatsapp/types.js';

// Parsed flows survive between requests while the isolate stays warm.
const flowCache = new Map<number, { updatedAt: string; flow: Flow }>();

/**
 * Router: picks the bot for an incoming message, loads/saves the user's session,
 * runs the flow engine and sends the replies.
 */
export function createRouter(deps: { config: Config; repo: Repo; wa: WhatsAppClient; log: Logger }) {
  const { config, repo, wa, log } = deps;

  function credentialsFor(bot: Bot, s: Settings): Credentials {
    return {
      accessToken: bot.accessToken || s.accessToken || config.WHATSAPP_TOKEN,
      phoneNumberId: bot.phoneNumberId || s.phoneNumberId || config.PHONE_NUMBER_ID,
      apiVersion: config.GRAPH_API_VERSION,
    };
  }

  function loadFlow(bot: Bot): Flow | null {
    const cached = flowCache.get(bot.id);
    if (cached?.updatedAt === bot.updatedAt) return cached.flow;
    const res = parseFlow(bot.flowJson);
    if (!res.ok) {
      log.error({ botId: bot.id, errors: res.errors }, 'Bot flow is invalid');
      return null;
    }
    flowCache.set(bot.id, { updatedAt: bot.updatedAt, flow: res.flow });
    return res.flow;
  }

  /**
   * Bots are matched on the phone number that received the message (per-bot override,
   * else the global one). When several active bots share a number, the one the user
   * last talked to wins, else the lowest id.
   */
  async function pickBot(msg: IncomingMessage, s: Settings): Promise<Bot | null> {
    const active = await repo.listActiveBots();
    let candidates = active.filter((b) => credentialsFor(b, s).phoneNumberId === msg.phoneNumberId);
    // Local development without any phone number configured: accept any number.
    if (candidates.length === 0) candidates = active.filter((b) => !credentialsFor(b, s).phoneNumberId);
    if (candidates.length <= 1) return candidates[0] ?? null;
    const recent = await repo.latestSessionAmong(candidates.map((b) => b.id), msg.from);
    return candidates.find((b) => b.id === recent?.botId) ?? candidates[0]!;
  }

  async function process(msg: IncomingMessage): Promise<void> {
    const settings = await repo.getSettings();
    const bot = await pickBot(msg, settings);
    if (!bot) {
      log.warn({ phoneNumberId: msg.phoneNumberId }, 'No active bot for this phone number; message ignored');
      return;
    }
    const flow = loadFlow(bot);
    await repo.logMessage({
      botId: bot.id,
      waUserId: msg.from,
      direction: 'in',
      waMessageId: msg.id,
      kind: msg.input.kind === 'reply' ? 'reply' : msg.input.kind === 'text' ? 'text' : msg.input.type,
      body: msg.input.kind === 'text' ? msg.input.text : msg.input.kind === 'reply' ? msg.input.title : `[${msg.input.type}]`,
    });
    if (!flow) return;

    const session = await repo.getSession(bot.id, msg.from);
    const result = step(flow, session?.currentNodeId ?? null, msg.input);

    if (result.nextNodeId) await repo.saveSession(bot.id, msg.from, result.nextNodeId);
    else await repo.clearSession(bot.id, msg.from);

    const creds = credentialsFor(bot, settings);
    for (const out of result.messages) {
      try {
        const { waMessageId } = await wa.send(creds, msg.from, out);
        await repo.logMessage({ botId: bot.id, waUserId: msg.from, direction: 'out', waMessageId, kind: out.kind, body: summarize(out) });
      } catch (err) {
        log.error({ botId: bot.id, to: mask(msg.from), err: (err as Error).message }, 'Failed to send WhatsApp message');
        await repo.logMessage({
          botId: bot.id,
          waUserId: msg.from,
          direction: 'out',
          waMessageId: null,
          kind: 'error',
          body: `${summarize(out)} — send failed: ${(err as Error).message}`,
        });
        break; // later messages would arrive out of context
      }
    }
    log.info({ botId: bot.id, from: mask(msg.from), node: result.nextNodeId ?? '(ended)' }, 'Message handled');
  }

  /**
   * Handles the messages of one webhook delivery in order. Duplicates (Meta redelivers
   * on timeouts) are dropped via an atomic insert into processed_messages.
   */
  async function handleAll(messages: IncomingMessage[]): Promise<void> {
    for (const msg of messages) {
      try {
        if (!(await repo.markProcessed(msg.id))) {
          log.info({ waMessageId: msg.id }, 'Duplicate message ignored');
          continue;
        }
        await process(msg);
      } catch (err) {
        log.error({ err: (err as Error).message }, 'Message processing failed');
      }
    }
  }

  return { handleAll };
}

export type Router = ReturnType<typeof createRouter>;

function summarize(m: Outbound): string {
  switch (m.kind) {
    case 'text':
      return m.text;
    case 'buttons':
      return `${m.text}\n[buttons: ${m.buttons.map((b) => b.title).join(' | ')}]`;
    case 'list':
      return `${m.text}\n[list "${m.button}": ${m.sections.flatMap((s) => s.rows.map((r) => r.title)).join(' | ')}]`;
  }
}
