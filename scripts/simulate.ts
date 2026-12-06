/**
 * Sends a fake Cloud API webhook to a running local server, so you can test flows
 * without a phone. Start `npm run dev` with DRY_RUN=1 in .dev.vars, then:
 *   npm run simulate -- "hi"
 *   npm run simulate -- --reply "main::faq" "FAQs"
 * Replies show up in the server log and in the admin UI's message list.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { hmacHex } from '../src/crypto.js';

// Read .dev.vars so the signature matches what the local Worker expects.
const devVars: Record<string, string> = {};
if (fs.existsSync('.dev.vars')) {
  for (const line of fs.readFileSync('.dev.vars', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m) devVars[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
  }
}

const args = process.argv.slice(2);
const from = process.env.SIM_FROM ?? '15550001111';
const phoneNumberId = process.env.SIM_PHONE_NUMBER_ID ?? (devVars.PHONE_NUMBER_ID || '000000000000000');
const url = process.env.SIM_URL ?? 'http://localhost:8787/webhook';

let message: Record<string, unknown>;
if (args[0] === '--reply') {
  const [, id, title = ''] = args;
  if (!id) throw new Error('usage: --reply <id> [title]');
  message = { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } };
} else {
  message = { type: 'text', text: { body: args.join(' ') || 'hi' } };
}

const payload = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_ID',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '15550000000', phone_number_id: phoneNumberId },
            contacts: [{ profile: { name: 'Sim User' }, wa_id: from }],
            messages: [{ from, id: `wamid.SIM${crypto.randomUUID().replace(/-/g, '')}`, timestamp: `${Math.floor(Date.now() / 1000)}`, ...message }],
          },
        },
      ],
    },
  ],
};

const body = JSON.stringify(payload);
const headers: Record<string, string> = { 'Content-Type': 'application/json' };
if (devVars.APP_SECRET) headers['X-Hub-Signature-256'] = 'sha256=' + (await hmacHex(devVars.APP_SECRET, body));
const res = await fetch(url, { method: 'POST', headers, body });
console.log(`POST ${url} -> ${res.status}`);
