import { z } from 'zod';

// Field limits are the Cloud API's own limits for interactive messages.
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'ids: 1-64 chars of letters, digits, _ or -');

const keywordRule = z.object({
  match: z.enum(['exact', 'contains']).default('contains'),
  keywords: z.array(z.string().trim().min(1).max(100)).min(1),
  next: id,
});

const messageNode = z.object({
  type: z.literal('message'),
  text: z.string().min(1).max(4096),
  next: id,
});

const menuNode = z.object({
  type: z.literal('menu'),
  text: z.string().min(1).max(1024),
  style: z.enum(['auto', 'buttons', 'list']).default('auto'),
  button: z.string().min(1).max(20).default('Choose'),
  sectionTitle: z.string().min(1).max(24).optional(),
  header: z.string().min(1).max(60).optional(),
  footer: z.string().min(1).max(60).optional(),
  options: z
    .array(
      z.object({
        id,
        title: z.string().min(1).max(24),
        description: z.string().min(1).max(72).optional(),
        next: id,
      }),
    )
    .min(1)
    .max(10),
});

const keywordNode = z.object({
  type: z.literal('keyword'),
  text: z.string().min(1).max(4096).optional(),
  rules: z.array(keywordRule).min(1),
  fallback: id.optional(),
});

const endNode = z.object({
  type: z.literal('end'),
  text: z.string().min(1).max(4096),
});

const node = z.discriminatedUnion('type', [messageNode, menuNode, keywordNode, endNode]);

export const FlowSchema = z.object({
  start: id,
  invalidText: z.string().min(1).max(1024).optional(),
  globalKeywords: z.array(keywordRule).default([]),
  nodes: z.record(id, node),
});

export type Flow = z.infer<typeof FlowSchema>;
export type FlowNode = z.infer<typeof node>;
export type MenuNode = z.infer<typeof menuNode>;
export type KeywordRule = z.infer<typeof keywordRule>;

export type ParseResult = { ok: true; flow: Flow } | { ok: false; errors: string[] };

/** Parses and validates a flow: JSON syntax, shape, API limits and node references. */
export function parseFlow(source: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (e) {
    return { ok: false, errors: [`Invalid JSON: ${(e as Error).message}`] };
  }

  const res = FlowSchema.safeParse(raw);
  if (!res.success) {
    return {
      ok: false,
      errors: res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    };
  }
  const flow = res.data;
  const errors: string[] = [];
  const has = (n: string) => Object.hasOwn(flow.nodes, n);
  const ref = (where: string, target: string) => {
    if (!has(target)) errors.push(`${where}: unknown node "${target}"`);
  };

  ref('start', flow.start);
  flow.globalKeywords.forEach((r, i) => ref(`globalKeywords.${i}.next`, r.next));

  for (const [nid, n] of Object.entries(flow.nodes)) {
    switch (n.type) {
      case 'message':
        ref(`nodes.${nid}.next`, n.next);
        break;
      case 'menu': {
        const seen = new Set<string>();
        n.options.forEach((o, i) => {
          ref(`nodes.${nid}.options.${i}.next`, o.next);
          if (seen.has(o.id)) errors.push(`nodes.${nid}.options.${i}.id: duplicate option id "${o.id}"`);
          seen.add(o.id);
        });
        if (n.style === 'buttons') {
          if (n.options.length > 3) errors.push(`nodes.${nid}: reply buttons allow at most 3 options (use style "list")`);
          n.options.forEach((o, i) => {
            if (o.title.length > 20) errors.push(`nodes.${nid}.options.${i}.title: button titles max 20 chars`);
          });
        }
        break;
      }
      case 'keyword':
        n.rules.forEach((r, i) => ref(`nodes.${nid}.rules.${i}.next`, r.next));
        if (n.fallback) ref(`nodes.${nid}.fallback`, n.fallback);
        break;
      case 'end':
        break;
    }
  }

  // A chain of message nodes that loops back on itself would never wait for input.
  for (const startId of Object.keys(flow.nodes)) {
    const seen = new Set<string>();
    let cur: string | undefined = startId;
    while (cur && flow.nodes[cur]?.type === 'message') {
      if (seen.has(cur)) {
        errors.push(`nodes.${startId}: message nodes form a loop with no menu/keyword/end to stop at`);
        break;
      }
      seen.add(cur);
      cur = (flow.nodes[cur] as { next: string }).next;
    }
  }

  return errors.length ? { ok: false, errors: [...new Set(errors)] } : { ok: true, flow };
}
