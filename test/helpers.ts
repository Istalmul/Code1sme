// Test harness: runs the Hono app in Node with in-memory stand-ins for D1, R2 and Graph.
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createApp } from '../worker/app.js';
import type { Env } from '../worker/env.js';

console.log = () => {};
console.warn = () => {};
console.error = () => {};

export function createTestD1(): D1Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const f of fs.readdirSync(new URL('../migrations/', import.meta.url)).sort()) {
    db.exec(fs.readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  }
  const norm = (a: unknown[]) => a.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v));
  const prepare = (sql: string) => {
    const stmt = db.prepare(sql);
    const bound = (args: unknown[]) => ({
      async first<T>() {
        return ((stmt.reader ? stmt.get(...norm(args)) : (stmt.run(...norm(args)), undefined)) ?? null) as T | null;
      },
      async all<T>() {
        return { results: (stmt.reader ? stmt.all(...norm(args)) : []) as T[], success: true, meta: {} };
      },
      async run() {
        if (stmt.reader) {
          stmt.all(...norm(args));
          return { success: true, results: [], meta: { changes: 0 } };
        }
        const r = stmt.run(...norm(args));
        return { success: true, results: [], meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
      },
    });
    return { bind: (...args: unknown[]) => bound(args), ...bound([]) };
  };
  const batch = async (stmts: Array<{ run: () => Promise<unknown> }>) => {
    db.exec('BEGIN');
    try {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  return { prepare, batch, raw: db } as unknown as D1Database;
}

export function createTestR2(): R2Bucket {
  const store = new Map<string, Uint8Array>();
  const toBytes = async (v: unknown): Promise<Uint8Array> => {
    if (typeof v === 'string') return new TextEncoder().encode(v);
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    if (v instanceof Uint8Array) return v;
    return new Uint8Array(await new Response(v as ReadableStream).arrayBuffer());
  };
  return {
    async put(key: string, v: unknown) { store.set(key, await toBytes(v)); return {}; },
    async get(key: string) {
      const b = store.get(key);
      return b ? { text: async () => new TextDecoder().decode(b), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) } : null;
    },
    async delete(key: string) { store.delete(key); },
  } as unknown as R2Bucket;
}

export interface GraphCall { method: string; url: URL; body: any; auth: string | null }

/** Fake Graph API: records calls and answers the endpoints the app uses. */
export function createFakeGraph() {
  const calls: GraphCall[] = [];
  let n = 0;
  const fetchImpl = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const body = init.body ? JSON.parse(init.body as string) : null;
    calls.push({ method: init.method ?? 'GET', url, body, auth: (init.headers as any)?.Authorization ?? null });
    const p = url.pathname;
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
    if (p.endsWith('/oauth/access_token')) return json({ access_token: 'BUSINESS_TOKEN_123456789' });
    if (p.endsWith('/subscribed_apps')) return json({ success: true });
    if (p.endsWith('/register')) return json({ success: true });
    if (p.endsWith('/smb_app_data')) return json({ request_id: 'r1' });
    if (p.endsWith('/phone_numbers')) return json({ data: [{ id: '5550001', display_phone_number: '+234 803 123 4567', verified_name: 'Mama Put Kitchen' }] });
    if (p.endsWith('/messages')) {
      if (body?.status === 'read') return json({ success: true });
      return json({ messages: [{ id: `wamid.OUT${++n}` }] });
    }
    if (/\/\d+$/.test(p)) {
      if ((init.headers as any)?.Authorization === 'Bearer bad-token-xxxxxxxxxxxxxxx') return json({ error: { message: 'Invalid OAuth access token', code: 190 } }, 401);
      return json({ id: p.split('/').pop(), display_phone_number: '+234 803 123 4567', verified_name: 'Mama Put Kitchen' });
    }
    return json({ error: { message: 'not mocked' } }, 404);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl, sent: () => calls.filter((c) => c.url.pathname.endsWith('/messages') && c.body?.type === 'text') };
}

export const APP_SECRET = 'test-app-secret';

export function setup(overrides: Partial<Env> = {}) {
  const graph = createFakeGraph();
  const env: Env = {
    DB: createTestD1(),
    FILES: createTestR2(),
    AI: {} as Ai,
    ENVIRONMENT: 'test',
    AI_MODE: 'mock',
    VERIFY_TOKEN: 'vt',
    META_APP_SECRET: APP_SECRET,
    META_APP_ID: '1234567890',
    META_CONFIG_ID: '9876543210',
    ENCRYPTION_KEY: 'test-encryption-key',
    ...overrides,
  };
  const app = createApp({ fetchImpl: graph.fetchImpl });
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

  async function request(path: string, init: { method?: string; body?: unknown; form?: FormData; headers?: Record<string, string>; cookie?: string; raw?: string } = {}) {
    const headers: Record<string, string> = { 'x-orderline': '1', ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers };
    let body: BodyInit | undefined;
    if (init.raw !== undefined) body = init.raw;
    else if (init.form) body = init.form;
    else if (init.body !== undefined) {
      body = JSON.stringify(init.body);
      headers['content-type'] = 'application/json';
    }
    const res = await app.request(`http://localhost${path}`, { method: init.method ?? (body ? 'POST' : 'GET'), headers, body }, env, ctx);
    while (pending.length) await Promise.all(pending.splice(0));
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }

  async function signup(company = 'Mama Put Kitchen', email = 'hello@mamaputkitchen.ng') {
    const r = await request('/api/auth/signup', { body: { company, email, password: 'correct horse battery' } });
    const cookie = r.headers.get('set-cookie')!.split(';')[0]!;
    return { cookie, res: r };
  }

  async function webhook(payload: object, signature?: string) {
    const raw = JSON.stringify(payload);
    const sig = signature ?? 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex');
    return request('/webhook', { raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig } });
  }

  return { env, app, graph, request, signup, webhook, db: (env.DB as any).raw as Database.Database };
}

let seq = 0;
export function inbound(text: string, opts: { from?: string; phoneNumberId?: string; name?: string; id?: string } = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '2348031234567', phone_number_id: opts.phoneNumberId ?? '5550001' },
      contacts: [{ wa_id: opts.from ?? '2348000000001', profile: { name: opts.name ?? 'Adaeze Okafor' } }],
      messages: [{ from: opts.from ?? '2348000000001', id: opts.id ?? `wamid.IN${++seq}`, timestamp: '1', type: 'text', text: { body: text } }],
    } }] }],
  };
}
