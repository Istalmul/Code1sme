import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkText, htmlToText } from '../worker/ai/knowledge.js';
import { buildSystemPrompt, interpret } from '../worker/ai/responder.js';
import { decryptSecret, encryptSecret, hashPassword, verifyPassword } from '../worker/lib/crypto.js';
import { parseWebhook } from '../worker/whatsapp/parse.js';

test('passwords hash and verify', async () => {
  const h = await hashPassword('s3cret-pass');
  assert.ok(await verifyPassword('s3cret-pass', h));
  assert.ok(!(await verifyPassword('wrong', h)));
});

test('secrets round-trip through AES-GCM and fail with the wrong key', async () => {
  const enc = await encryptSecret('EAAG...', 'key-one');
  assert.equal(await decryptSecret(enc, 'key-one'), 'EAAG...');
  await assert.rejects(decryptSecret(enc, 'key-two'));
});

test('chunking keeps chunks bounded and covers the text', () => {
  const text = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}. ${'word '.repeat(40)}`).join('\n\n');
  const chunks = chunkText(text);
  assert.ok(chunks.length > 3);
  assert.ok(chunks.every((c) => c.length <= 1100));
  assert.ok(chunks.at(-1)!.includes('Paragraph 39'));
});

test('handoff marker is detected and stripped', () => {
  assert.deepEqual(interpret('[[HANDOFF]]').handoff, true);
  const r = interpret('Got it: 2 jollof to Lekki. A team member will confirm. [[HANDOFF]]');
  assert.equal(r.handoff, true);
  assert.ok(!r.text.includes('HANDOFF'));
});

test('system prompt contains knowledge and owner instructions', () => {
  const p = buildSystemPrompt({ id: 'w', name: 'Shop', aiEnabled: true, aiInstructions: 'Use Pidgin.', createdAt: '' }, [{ id: '1', text: 'Jollof N4,500', source: 'menu.pdf', score: 1 }]);
  assert.match(p, /Jollof N4,500/);
  assert.match(p, /Use Pidgin/);
});

test('webhook parser handles text, interactive, captions, and ignores reactions', () => {
  const msgs = parseWebhook({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1' }, contacts: [{ wa_id: '2', profile: { name: 'A' } }], messages: [
      { id: 'a', from: '2', type: 'text', text: { body: 'hi' } },
      { id: 'b', from: '2', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'x', title: 'Menu' } } },
      { id: 'c', from: '2', type: 'image', image: { caption: 'is this available?' } },
      { id: 'd', from: '2', type: 'reaction', reaction: { emoji: '👍' } },
      { id: 'e', from: '2', type: 'audio', audio: {} },
    ] } }] }],
  });
  assert.deepEqual(msgs.map((m) => m.text), ['hi', 'Menu', 'is this available?', null]);
});

test('html to text strips scripts and tags', () => {
  assert.equal(htmlToText('<p>Hello</p><script>x()</script><b>World</b>'), 'Hello\n World');
});
