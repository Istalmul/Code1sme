import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createApp } from '../src/app.js';
import type { Env } from '../src/config.js';
import { createRepo } from '../src/db/repo.js';
import { createTestD1 } from './d1-shim.js';

// Silence structured logs during tests.
console.log = () => {};
console.warn = () => {};
console.error = () => {};

function setup() {
  const calls: Array<{ url: string; body: any; auth: string }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string), auth: (init.headers as any).Authorization });
    return new Response(JSON.stringify({ messages: [{ id: `wamid.OUT${calls.length}` }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const env: Env = {
    DB: createTestD1(), ENVIRONMENT: 'test', VERIFY_TOKEN: 'vt', WHATSAPP_TOKEN: 'secret-token',
    PHONE_NUMBER_ID: '111', GRAPH_API_VERSION: 'v21.0', APP_SECRET: 'appsecret', DRY_RUN: '0',
  };
  const repo = createRepo(env.DB);
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
  const hono = createApp({ fetchImpl });
  const app = {
    inject: async (o: { method?: string; url: string; payload?: string; headers?: Record<string, string> }) => {
      const res = await hono.request(`http://localhost${o.url}`, { method: o.method ?? 'GET', body: o.payload, headers: o.headers }, env, ctx);
      await Promise.all(pending.splice(0));
      return { statusCode: res.status, body: await res.text() };
    },
  };
  const ready = repo.createBot({
    name: 'Shop',
    flowJson: fs.readFileSync(new URL('../examples/shop-bot.json', import.meta.url), 'utf8'),
    isActive: true, phoneNumberId: null, accessToken: null,
  });
  return { app, repo, calls, ready };
}

const payload = (msg: object, phoneNumberId = '111') => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'W', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId },
    contacts: [{ wa_id: '15550001111', profile: { name: 'A' } }],
    messages: [{ from: '15550001111', timestamp: '1', ...msg }],
  } }] }],
});

const sign = (body: string) => 'sha256=' + crypto.createHmac('sha256', 'appsecret').update(body).digest('hex');

async function post(app: { inject: Function }, obj: object, signature?: string) {
  const body = JSON.stringify(obj);
  return app.inject({ method: 'POST', url: '/webhook', payload: body,
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature ?? sign(body) } });
}

test('GET /webhook echoes challenge only with the right token', async () => {
  const { app, ready } = setup();
  await ready;
  const ok = await app.inject({ url: '/webhook?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=12345' });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body, '12345');
  const bad = await app.inject({ url: '/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1' });
  assert.equal(bad.statusCode, 403);
});

test('POST /webhook rejects bad signatures', async () => {
  const { app, ready } = setup();
  await ready;
  const res = await post(app, payload({ id: 'm0', type: 'text', text: { body: 'hi' } }), 'sha256=00');
  assert.equal(res.statusCode, 401);
});

test('text message gets welcome + buttons via Graph API; duplicates are ignored', async () => {
  const { app, repo, calls, ready } = setup();
  await ready;
  const msg = payload({ id: 'wamid.A', type: 'text', text: { body: 'hello' } });
  assert.equal((await post(app, msg)).statusCode, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.url, 'https://graph.facebook.com/v21.0/111/messages');
  assert.equal(calls[0]!.auth, 'Bearer secret-token');
  assert.equal(calls[1]!.body.interactive.type, 'button');
  assert.equal((await repo.getSession(1, '15550001111'))!.currentNodeId, 'main');

  await post(app, msg); // Meta redelivery
  assert.equal(calls.length, 2);
});

test('interactive list reply advances the session', async () => {
  const { app, repo, calls, ready } = setup();
  await ready;
  await repo.saveSession(1, '15550001111', 'faq');
  await post(app, payload({ id: 'wamid.B', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'faq::payment', title: 'Payment methods' } } }));
  assert.match(calls[0]!.body.text.body, /cards/);
  assert.equal((await repo.getSession(1, '15550001111'))!.currentNodeId, 'anything_else');
});

test('statuses and unknown numbers are ignored safely', async () => {
  const { app, calls, ready } = setup();
  await ready;
  const statusOnly = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: '111' }, statuses: [{ id: 'x', status: 'delivered' }] } }] }] };
  assert.equal((await post(app, statusOnly)).statusCode, 200);
  assert.equal((await post(app, payload({ id: 'wamid.C', type: 'text', text: { body: 'hi' } }, '999'))).statusCode, 200);
  assert.equal(calls.length, 0);
});

test('inactive bots do not reply', async () => {
  const { app, repo, calls, ready } = setup();
  await ready;
  await repo.setBotActive(1, false);
  await post(app, payload({ id: 'wamid.D', type: 'text', text: { body: 'hi' } }));
  assert.equal(calls.length, 0);
});

test('admin rejects invalid flow JSON and saves valid flows', async () => {
  const { app, repo, ready } = setup();
  await ready;
  const bad = await app.inject({ method: 'POST', url: '/admin/bots/1', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ name: 'Shop', flowJson: '{oops', phoneNumberId: '' }).toString() });
  assert.equal(bad.statusCode, 400);
  assert.match(bad.body, /Invalid JSON/);
  const flowJson = JSON.stringify({ start: 'e', nodes: { e: { type: 'end', text: 'bye' } } });
  const ok = await app.inject({ method: 'POST', url: '/admin/bots/1', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ name: 'Shop 2', flowJson, phoneNumberId: '' }).toString() });
  assert.equal(ok.statusCode, 303);
  assert.equal((await repo.getBot(1))!.name, 'Shop 2');
});

test('admin is locked in production without a password, and checks Basic auth when set', async () => {
  const hono = createApp();
  const base = { DB: createTestD1(), ENVIRONMENT: 'production' };
  const locked = await hono.request('http://localhost/admin', {}, base as Env);
  assert.equal(locked.status, 503);
  const env = { ...base, ADMIN_PASSWORD: 'pw' } as Env;
  assert.equal((await hono.request('http://localhost/admin', {}, env)).status, 401);
  const auth = { authorization: 'Basic ' + Buffer.from('admin:pw').toString('base64') };
  assert.equal((await hono.request('http://localhost/admin', { headers: auth }, env)).status, 200);
});
