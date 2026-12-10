/**
 * Sends a fake WhatsApp message to your local server, as if a customer wrote it.
 *   npm run simulate -- "Do you deliver to Lekki?"
 *   SIM_FROM=2348000000002 SIM_NAME="Tunde" npm run simulate -- "I want a refund"
 * Connect WhatsApp first (Settings > Connect > Enter API credentials; with DRY_RUN=1 any values work).
 * The phone number ID you entered there must match SIM_PHONE_NUMBER_ID (default 100000000000000).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

const vars: Record<string, string> = {};
if (fs.existsSync('.dev.vars')) {
  for (const line of fs.readFileSync('.dev.vars', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) vars[m[1]!] = m[2]!;
  }
}
const text = process.argv.slice(2).join(' ') || 'Hi! What do you sell?';
const from = process.env.SIM_FROM ?? '2348000000001';
const payload = {
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: '15550100000', phone_number_id: process.env.SIM_PHONE_NUMBER_ID ?? '100000000000000' },
    contacts: [{ wa_id: from, profile: { name: process.env.SIM_NAME ?? 'Adaeze Okafor' } }],
    messages: [{ from, id: `wamid.SIM${crypto.randomUUID().replace(/-/g, '')}`, timestamp: `${Math.floor(Date.now() / 1000)}`, type: 'text', text: { body: text } }],
  } }] }],
};
const body = JSON.stringify(payload);
const headers: Record<string, string> = { 'Content-Type': 'application/json' };
if (vars.META_APP_SECRET) headers['X-Hub-Signature-256'] = 'sha256=' + crypto.createHmac('sha256', vars.META_APP_SECRET).update(body).digest('hex');
const url = process.env.SIM_URL ?? 'http://localhost:5173/webhook';
const res = await fetch(url, { method: 'POST', headers, body });
console.log(`POST ${url} -> ${res.status}`);
