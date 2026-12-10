// Turns a Cloud API webhook into the inbound messages we act on.
// Ref: https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples

export interface IncomingMessage {
  id: string;
  from: string; // wa_id: digits only, no "+". Also the "to" we reply with.
  phoneNumberId: string;
  profileName: string | null;
  text: string | null; // null for media and other types we can't read
  type: string;
}

// Types that carry no user intent and must not trigger a reply.
// "reaction" = emoji on one of our messages, "system" = user changed number,
// "unsupported" = content the Cloud API can't deliver to us.
const SILENT = new Set(['reaction', 'system', 'unsupported', 'ephemeral', 'request_welcome']);

export function parseWebhook(payload: any): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return out;
  for (const entry of payload.entry) {
    for (const change of entry?.changes ?? []) {
      // Delivery receipts arrive on the same "messages" field but as value.statuses
      // with no value.messages; they fall through here. Coexistence numbers also send
      // "smb_message_echoes" (messages the owner typed in the Business app): ignored.
      if (change?.field !== 'messages') continue;
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (typeof phoneNumberId !== 'string' || !Array.isArray(value?.messages)) continue;
      for (const m of value.messages) {
        if (typeof m?.id !== 'string' || typeof m.from !== 'string' || typeof m.type !== 'string' || SILENT.has(m.type)) continue;
        const contact = value.contacts?.find((c: any) => c?.wa_id === m.from) ?? value.contacts?.[0];
        out.push({
          id: m.id,
          from: m.from,
          phoneNumberId,
          profileName: typeof contact?.profile?.name === 'string' ? contact.profile.name : null,
          text: textOf(m),
          type: m.type,
        });
      }
    }
  }
  return out;
}

function textOf(m: any): string | null {
  if (m.type === 'text' && typeof m.text?.body === 'string') return m.text.body;
  // Taps on interactive buttons/lists come back as type "interactive".
  const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
  if (m.type === 'interactive' && typeof r?.title === 'string') return r.title;
  // Template quick-reply buttons use type "button" instead.
  if (m.type === 'button' && typeof m.button?.text === 'string') return m.button.text;
  // Media captions are the only readable text on images/videos/documents.
  const caption = m[m.type]?.caption;
  return typeof caption === 'string' && caption.trim() ? caption : null;
}
