import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inbound, setup } from './helpers.js';

const MENU = `Mama Put Kitchen menu and delivery

Jollof rice with chicken: N4,500. Fried rice with turkey: N5,200. Pounded yam and egusi: N3,800.

Delivery: we deliver to Lekki, Victoria Island and Ikoyi. Delivery takes about 40 minutes. Delivery fee N1,000.

Opening hours: Monday to Saturday 10am to 10pm.`;

async function connected() {
  const t = setup();
  const { cookie } = await t.signup();
  const c = await t.request('/api/integrations/whatsapp/manual', { cookie, body: { accessToken: 'EAAG-manual-token-abcdefghijkl', phoneNumberId: '5550001', wabaId: '777000' } });
  assert.equal(c.status, 200, c.text);
  return { ...t, cookie };
}

async function withMenu() {
  const t = await connected();
  const form = new FormData();
  form.append('file', new File([MENU], 'menu.txt', { type: 'text/plain' }));
  const up = await t.request('/api/knowledge/upload', { cookie: t.cookie, form });
  assert.equal(up.status, 201, up.text);
  return t;
}

test('sign up, me, logout, login (wrong password rejected)', async () => {
  const t = setup();
  const { cookie } = await t.signup();
  const me = await t.request('/api/auth/me', { cookie });
  assert.equal(me.json.workspace.name, 'Mama Put Kitchen');
  assert.equal((await t.request('/api/auth/signup', { body: { company: 'X Co', email: 'hello@mamaputkitchen.ng', password: '12345678' } })).status, 409);
  await t.request('/api/auth/logout', { cookie, body: {} });
  assert.equal((await t.request('/api/auth/me', { cookie })).status, 401);
  assert.equal((await t.request('/api/auth/login', { body: { email: 'hello@mamaputkitchen.ng', password: 'nope-nope' } })).status, 401);
  const ok = await t.request('/api/auth/login', { body: { email: 'HELLO@mamaputkitchen.ng', password: 'correct horse battery' } });
  assert.equal(ok.status, 200);
});

test('signup validation returns field errors', async () => {
  const t = setup();
  const r = await t.request('/api/auth/signup', { body: { company: 'A', email: 'not-an-email', password: 'short' } });
  assert.equal(r.status, 400);
  assert.ok(r.json.fields.company && r.json.fields.email && r.json.fields.password);
});

test('state-changing API calls need the X-Orderline header (CSRF guard)', async () => {
  const t = setup();
  const r = await t.request('/api/auth/signup', { body: { company: 'ABC', email: 'a@b.co', password: '12345678' }, headers: { 'x-orderline': '' } });
  assert.equal(r.status, 403);
});

test('manual connect encrypts the token and rejects bad tokens', async () => {
  const t = await connected();
  const row = t.db.prepare('SELECT access_token_enc FROM channels').get() as any;
  assert.match(row.access_token_enc, /^v1:/);
  assert.ok(!row.access_token_enc.includes('EAAG'));
  const bad = await t.request('/api/integrations/whatsapp/manual', { cookie: t.cookie, body: { accessToken: 'bad-token-xxxxxxxxxxxxxxx', phoneNumberId: '5550002' } });
  assert.equal(bad.status, 400);
  const list = await t.request('/api/integrations', { cookie: t.cookie });
  assert.equal(list.json.channels[0].displayPhone, '+234 803 123 4567');
  assert.equal(JSON.stringify(list.json).includes('EAAG'), false);
});

test('uploaded text is indexed and the AI answers on WhatsApp from it', async () => {
  const t = await withMenu();
  const docs = await t.request('/api/knowledge/documents', { cookie: t.cookie });
  assert.equal(docs.json.documents[0].status, 'indexed');

  assert.equal((await t.webhook(inbound('Hi! Do you deliver to Lekki? How much is jollof rice with chicken?'))).status, 200);
  const sent = t.graph.sent();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.auth, 'Bearer EAAG-manual-token-abcdefghijkl');
  assert.equal(sent[0]!.url.pathname, '/v26.0/5550001/messages');
  assert.match(sent[0]!.body.text.body, /Lekki|4,500/);
  // typing indicator + read receipt went out first
  assert.ok(t.graph.calls.some((c) => c.body?.status === 'read' && c.body?.typing_indicator));

  const list = await t.request('/api/conversations', { cookie: t.cookie });
  const conv = list.json.conversations[0];
  assert.equal(conv.contactName, 'Adaeze Okafor');
  assert.equal(conv.status, 'open');
  const view = await t.request(`/api/conversations/${conv.id}`, { cookie: t.cookie });
  assert.equal(view.json.messages.length, 2);
  assert.equal(view.json.messages[1].sender, 'ai');
  assert.equal(typeof view.json.messages[1].responseMs, 'number');
});

test('duplicate webhook deliveries are ignored; bad signatures rejected; statuses ignored', async () => {
  const t = await withMenu();
  const p = inbound('jollof rice price', { id: 'wamid.DUP' });
  await t.webhook(p);
  await t.webhook(p);
  assert.equal(t.graph.sent().length, 1);
  assert.equal((await t.webhook(p, 'sha256=' + '0'.repeat(64))).status, 401);
  const statuses = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '5550001' }, statuses: [{ id: 'x', status: 'read' }] } }] }] };
  assert.equal((await t.webhook(statuses)).status, 200);
  assert.equal(t.graph.sent().length, 1);
});

test('unanswerable question escalates, records a knowledge gap, and pauses the AI', async () => {
  const t = await withMenu();
  await t.webhook(inbound('Can I book the whole restaurant for a wedding?'));
  const [conv] = (await t.request('/api/conversations', { cookie: t.cookie })).json.conversations;
  assert.equal(conv.status, 'escalated');
  assert.equal(conv.aiPaused, true);
  assert.equal((await t.request('/api/auth/me', { cookie: t.cookie })).json.escalated, 1);
  const gaps = await t.request('/api/knowledge/gaps', { cookie: t.cookie });
  assert.equal(gaps.json.gaps.length, 1);

  // While paused, the AI stays quiet.
  const before = t.graph.sent().length;
  await t.webhook(inbound('Hello??'));
  assert.equal(t.graph.sent().length, before);

  // A person replies from the inbox, then answers the gap so the AI learns it.
  const reply = await t.request(`/api/conversations/${conv.id}/messages`, { cookie: t.cookie, body: { text: 'Yes! Call us on 0803 123 4567 to book.' } });
  assert.equal(reply.status, 201);
  assert.equal(t.graph.sent().at(-1)!.body.text.body, 'Yes! Call us on 0803 123 4567 to book.');
  const ans = await t.request(`/api/knowledge/gaps/${gaps.json.gaps[0].id}/answer`, { cookie: t.cookie, body: { answer: 'Yes, we host weddings. Call 0803 123 4567.' } });
  assert.equal(ans.status, 200);
  const test = await t.request('/api/knowledge/test', { cookie: t.cookie, body: { question: 'can I book the restaurant for a wedding' } });
  assert.equal(test.json.handoff, false);
  assert.match(test.json.text, /weddings/);

  // Hand back to AI clears the escalation.
  const patched = await t.request(`/api/conversations/${conv.id}`, { method: 'PATCH', cookie: t.cookie, body: { aiPaused: false } });
  assert.equal(patched.json.conversation.status, 'open');
});

test('agents cannot send free-form messages after the 24-hour window', async () => {
  const t = await withMenu();
  await t.webhook(inbound('jollof price'));
  const [conv] = (await t.request('/api/conversations', { cookie: t.cookie })).json.conversations;
  t.db.prepare('UPDATE conversations SET last_customer_at = ?').run(new Date(Date.now() - 25 * 3600_000).toISOString());
  const r = await t.request(`/api/conversations/${conv.id}/messages`, { cookie: t.cookie, body: { text: 'hello' } });
  assert.equal(r.status, 409);
});

test('workspaces are isolated from each other', async () => {
  const t = await withMenu();
  await t.webhook(inbound('jollof price'));
  const [conv] = (await t.request('/api/conversations', { cookie: t.cookie })).json.conversations;
  const other = await t.signup('Other Shop', 'owner@other.shop');
  assert.equal((await t.request(`/api/conversations/${conv.id}`, { cookie: other.cookie })).status, 404);
  assert.equal((await t.request('/api/conversations', { cookie: other.cookie })).json.conversations.length, 0);
  assert.equal((await t.request('/api/knowledge/documents', { cookie: other.cookie })).json.documents.length, 0);
  const test = await t.request('/api/knowledge/test', { cookie: other.cookie, body: { question: 'jollof rice price' } });
  assert.equal(test.json.handoff, true); // other workspace's knowledge is invisible
});

test('Embedded Signup: code exchange, webhook subscription, number registration', async () => {
  const t = setup();
  const { cookie } = await t.signup();
  const r = await t.request('/api/integrations/whatsapp/embedded-signup', { cookie, body: { code: 'AQB-code-from-meta-123', event: 'FINISH', wabaId: '777000', phoneNumberId: '5550001', businessId: '888000' } });
  assert.equal(r.status, 200, r.text);
  const paths = t.graph.calls.map((c) => `${c.method} ${c.url.pathname}`);
  assert.ok(paths.includes('GET /v26.0/oauth/access_token'));
  assert.ok(paths.includes('POST /v26.0/777000/subscribed_apps'));
  assert.ok(paths.includes('POST /v26.0/5550001/register'));
  const reg = t.graph.calls.find((c) => c.url.pathname.endsWith('/register'))!;
  assert.match(reg.body.pin, /^\d{6}$/);
  const ch = t.db.prepare('SELECT connected_via, two_step_pin_enc FROM channels').get() as any;
  assert.equal(ch.connected_via, 'embedded_signup');
  assert.match(ch.two_step_pin_enc, /^v1:/);
});

test('Embedded Signup for a WhatsApp Business app number skips registration and syncs data', async () => {
  const t = setup();
  const { cookie } = await t.signup();
  const r = await t.request('/api/integrations/whatsapp/embedded-signup', { cookie, body: { code: 'AQB-code-from-meta-123', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', wabaId: '777000' } });
  assert.equal(r.status, 200, r.text);
  const paths = t.graph.calls.map((c) => c.url.pathname);
  assert.ok(!paths.some((p) => p.endsWith('/register')));
  assert.ok(paths.includes('/v26.0/777000/phone_numbers'));
  assert.equal(t.graph.calls.filter((c) => c.url.pathname.endsWith('/smb_app_data')).length, 2);
});

test('connect links work once and only for their workspace', async () => {
  const t = setup();
  const { cookie } = await t.signup();
  const link = await t.request('/api/integrations/whatsapp/connect-link', { cookie, body: {} });
  const token = new URL(link.json.url).pathname.split('/').pop()!;
  const info = await t.request(`/api/connect/${token}`);
  assert.equal(info.json.workspaceName, 'Mama Put Kitchen');
  const body = { code: 'AQB-code-from-meta-123', event: 'FINISH', wabaId: '777000', phoneNumberId: '5550001' };
  assert.equal((await t.request(`/api/connect/${token}/complete`, { body })).status, 200);
  assert.equal((await t.request(`/api/connect/${token}/complete`, { body })).status, 410);
  assert.equal((await t.request('/api/connect/not-a-real-token-aaaaaaaaaaaa')).status, 410);
});

test('webhook verification echoes the challenge only with the right token', async () => {
  const t = setup();
  const ok = await t.request('/webhook?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42');
  assert.equal(ok.text, '42');
  assert.equal((await t.request('/webhook?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42')).status, 403);
});

test('dashboard reports conversations, escalation and response time', async () => {
  const t = await withMenu();
  await t.webhook(inbound('jollof rice price', { from: '2348000000001' }));
  await t.webhook(inbound('I want to complain to a manager', { from: '2348000000002', name: 'Tunde' }));
  const d = await t.request('/api/dashboard', { cookie: t.cookie });
  assert.equal(d.json.stats.totalConversations, 2);
  assert.equal(d.json.stats.escalationRate, 50);
  assert.equal(typeof d.json.stats.avgResponseSeconds, 'number');
  assert.equal(d.json.topChannels[0].count, 2);
  assert.deepEqual(d.json.setup, { whatsappConnected: true, knowledgeAdded: true, aiEnabled: true });
  const a = await t.request('/api/analytics?days=7', { cookie: t.cookie });
  assert.equal(a.json.series.length, 7);
  assert.equal(a.json.series.at(-1).total, 2);
});

test('knowledge upload rejects unsupported and oversized files', async () => {
  const t = setup();
  const { cookie } = await t.signup();
  const f1 = new FormData();
  f1.append('file', new File(['MZ'], 'virus.exe'));
  assert.equal((await t.request('/api/knowledge/upload', { cookie, form: f1 })).status, 400);
  const f2 = new FormData();
  f2.append('file', new File([new Uint8Array(11 * 1024 * 1024)], 'big.pdf'));
  assert.equal((await t.request('/api/knowledge/upload', { cookie, form: f2 })).status, 413);
});
