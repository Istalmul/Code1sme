import type { Flow, FlowNode, KeywordRule, MenuNode } from './schema.js';
import type { IncomingInput, Outbound } from '../whatsapp/types.js';

export interface StepResult {
  messages: Outbound[];
  /** Node the user is now waiting on; null means the session should be cleared. */
  nextNodeId: string | null;
}

export const RESET_COMMAND = '/reset';
const MAX_STEPS = 50;
const REPLY_ID_SEP = '::';

/** Interactive reply ids encode "<menuNodeId>::<optionId>" so taps on older menus still resolve. */
export const encodeReplyId = (nodeId: string, optionId: string) => `${nodeId}${REPLY_ID_SEP}${optionId}`;

/**
 * Pure state-machine step: given the flow, the user's current node and their input,
 * returns what to send and where the user ends up. No I/O.
 */
export function step(flow: Flow, currentNodeId: string | null, input: IncomingInput): StepResult {
  const text = input.kind === 'text' ? input.text.trim() : input.kind === 'reply' ? input.title.trim() : '';

  if (input.kind === 'text' && text.toLowerCase() === RESET_COMMAND) return run(flow, flow.start);

  const current = currentNodeId ? flow.nodes[currentNodeId] : undefined;
  if (!currentNodeId || !current) return run(flow, flow.start);

  // 1. Tap on an interactive option (possibly from an earlier menu).
  if (input.kind === 'reply') {
    const target = resolveReplyId(flow, input.id);
    if (target) return run(flow, target);
  }

  // 2. Node-specific matching of typed text (or the title of an unknown reply).
  if (text) {
    if (current.type === 'menu') {
      const opt = matchMenuOption(current, text);
      if (opt) return run(flow, opt.next);
    } else if (current.type === 'keyword') {
      const next = matchRules(current.rules, text);
      if (next) return run(flow, next);
    }

    // 3. Flow-wide keywords work from anywhere.
    const global = matchRules(flow.globalKeywords, text);
    if (global) return run(flow, global);
  }

  // 4. No match.
  if (current.type === 'keyword' && current.fallback) return run(flow, current.fallback);
  if (current.type === 'menu' || current.type === 'keyword') {
    const messages: Outbound[] = [];
    if (flow.invalidText) messages.push({ kind: 'text', text: flow.invalidText });
    messages.push(...render(currentNodeId, current));
    return { messages, nextNodeId: currentNodeId };
  }

  // A session should only ever rest on menu/keyword nodes; recover by restarting.
  return run(flow, flow.start);
}

/** Executes nodes from `nodeId` until one waits for input or the flow ends. */
export function run(flow: Flow, nodeId: string): StepResult {
  const messages: Outbound[] = [];
  let id = nodeId;
  for (let i = 0; i < MAX_STEPS; i++) {
    const node = flow.nodes[id];
    if (!node) throw new Error(`Flow references missing node "${id}"`);
    messages.push(...render(id, node));
    switch (node.type) {
      case 'message':
        id = node.next;
        continue;
      case 'menu':
      case 'keyword':
        return { messages, nextNodeId: id };
      case 'end':
        return { messages, nextNodeId: null };
    }
  }
  throw new Error('Flow exceeded max steps without waiting for input');
}

function render(nodeId: string, node: FlowNode): Outbound[] {
  switch (node.type) {
    case 'message':
    case 'end':
      return [{ kind: 'text', text: node.text }];
    case 'keyword':
      return node.text ? [{ kind: 'text', text: node.text }] : [];
    case 'menu':
      return [renderMenu(nodeId, node)];
  }
}

function renderMenu(nodeId: string, node: MenuNode): Outbound {
  const useButtons =
    node.style === 'buttons' ||
    (node.style === 'auto' && node.options.length <= 3 && node.options.every((o) => o.title.length <= 20));
  const extra = { header: node.header, footer: node.footer };
  if (useButtons) {
    return {
      kind: 'buttons',
      text: node.text,
      buttons: node.options.map((o) => ({ id: encodeReplyId(nodeId, o.id), title: o.title })),
      ...extra,
    };
  }
  return {
    kind: 'list',
    text: node.text,
    button: node.button,
    sections: [
      {
        title: node.sectionTitle,
        rows: node.options.map((o) => ({
          id: encodeReplyId(nodeId, o.id),
          title: o.title,
          ...(o.description ? { description: o.description } : {}),
        })),
      },
    ],
    ...extra,
  };
}

function resolveReplyId(flow: Flow, replyId: string): string | null {
  const [nodeId, optionId] = replyId.split(REPLY_ID_SEP);
  const node = nodeId ? flow.nodes[nodeId] : undefined;
  if (node?.type !== 'menu') return null;
  return node.options.find((o) => o.id === optionId)?.next ?? null;
}

/** Users can also type an option's title or its 1-based number. */
function matchMenuOption(node: MenuNode, text: string) {
  const t = text.toLowerCase();
  const n = Number.parseInt(t, 10);
  if (String(n) === t && n >= 1 && n <= node.options.length) return node.options[n - 1];
  return node.options.find((o) => o.title.toLowerCase() === t) ?? null;
}

export function matchRules(rules: KeywordRule[], text: string): string | null {
  const t = text.toLowerCase();
  for (const r of rules) {
    for (const k of r.keywords) {
      const kw = k.toLowerCase();
      if (r.match === 'exact' ? t === kw : t.includes(kw)) return r.next;
    }
  }
  return null;
}
