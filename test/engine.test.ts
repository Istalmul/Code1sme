import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { step } from '../src/flow/engine.js';
import { parseFlow, type Flow } from '../src/flow/schema.js';

const res = parseFlow(fs.readFileSync(new URL('../examples/shop-bot.json', import.meta.url), 'utf8'));
assert.ok(res.ok, JSON.stringify(!res.ok && res.errors));
const flow = (res as { ok: true; flow: Flow }).flow;
const text = (t: string) => ({ kind: 'text' as const, text: t });

test('new user gets welcome + main menu buttons', () => {
  const r = step(flow, null, text('anything'));
  assert.equal(r.nextNodeId, 'main');
  assert.equal(r.messages[0]!.kind, 'text');
  assert.equal(r.messages[1]!.kind, 'buttons');
});

test('button reply id routes to the option target', () => {
  const r = step(flow, 'main', { kind: 'reply', id: 'main::faq', title: 'FAQs' });
  assert.equal(r.nextNodeId, 'faq');
  assert.equal(r.messages[0]!.kind, 'list');
});

test('typed option number and title work on menus', () => {
  assert.equal(step(flow, 'main', text('2')).nextNodeId, 'faq');
  assert.equal(step(flow, 'main', text('  faqs ')).nextNodeId, 'faq');
});

test('unknown input re-prompts the current menu', () => {
  const r = step(flow, 'faq', text('banana'));
  assert.equal(r.nextNodeId, 'faq');
  assert.equal(r.messages.length, 2);
  assert.equal(r.messages[1]!.kind, 'list');
});

test('keyword node matches case-insensitively with contains', () => {
  const r = step(flow, 'ask', text('Can I get a REFUND?'));
  assert.equal(r.nextNodeId, 'anything_else');
  assert.match((r.messages[0] as { text: string }).text, /returned/);
});

test('keyword fallback ends the session with the follow-up message', () => {
  const r = step(flow, 'ask', text('do you have purple hats'));
  assert.equal(r.nextNodeId, null);
});

test('global exact keyword jumps from anywhere', () => {
  assert.equal(step(flow, 'faq', text('MENU')).nextNodeId, 'main');
});

test('/reset returns to start', () => {
  const r = step(flow, 'faq', text('/reset'));
  assert.equal(r.nextNodeId, 'main');
  assert.equal(r.messages[0]!.kind, 'text');
});

test('end node clears the session', () => {
  const r = step(flow, 'anything_else', { kind: 'reply', id: 'anything_else::done', title: "No, I'm done" });
  assert.equal(r.nextNodeId, null);
});

test('validation catches bad references, button limits and invalid JSON', () => {
  assert.equal(parseFlow('{').ok, false);
  const bad = parseFlow(
    JSON.stringify({
      start: 'a',
      nodes: {
        a: { type: 'menu', text: 'x', style: 'buttons', options: [1, 2, 3, 4].map((i) => ({ id: `o${i}`, title: `T${i}`, next: 'zzz' })) },
      },
    }),
  );
  assert.equal(bad.ok, false);
  const errs = (bad as { errors: string[] }).errors.join('\n');
  assert.match(errs, /unknown node "zzz"/);
  assert.match(errs, /at most 3/);
});
