import type { IncomingMessage, WebhookPayload, WaMessage, IncomingInput } from './types.js';

// Message types that carry no user intent and must not trigger a reply.
// "reaction" = emoji on one of our messages, "system" = user changed number,
// "unsupported" = content Cloud API can't deliver to us (e.g. some polls).
const SILENT_TYPES = new Set(['reaction', 'system', 'unsupported', 'ephemeral', 'request_welcome']);

export function parseWebhook(payload: WebhookPayload): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return out;

  for (const entry of payload.entry) {
    for (const change of entry?.changes ?? []) {
      // Delivery receipts (sent/delivered/read/failed) arrive on the same "messages"
      // field but under value.statuses with no value.messages, so they fall through here.
      if (change?.field !== 'messages') continue;
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId || !Array.isArray(value?.messages)) continue;

      for (const m of value.messages) {
        if (!m?.id || !m.from || !m.type || SILENT_TYPES.has(m.type)) continue;
        const contact = value.contacts?.find((c) => c.wa_id === m.from) ?? value.contacts?.[0];
        out.push({
          id: m.id,
          // `from` is the wa_id: digits only, no "+". It is also the "to" we reply with.
          from: m.from,
          phoneNumberId,
          profileName: contact?.profile?.name ?? null,
          input: toInput(m),
        });
      }
    }
  }
  return out;
}

function toInput(m: WaMessage): IncomingInput {
  if (m.type === 'text' && typeof m.text?.body === 'string') {
    return { kind: 'text', text: m.text.body };
  }
  if (m.type === 'interactive') {
    // Taps on our interactive messages come back as type "interactive" with the
    // id we set when sending, under button_reply or list_reply.
    const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
    if (r?.id) return { kind: 'reply', id: r.id, title: r.title ?? '' };
  }
  if (m.type === 'button') {
    // Quick-reply buttons on *template* messages use type "button" (not
    // "interactive") and only give us the payload + text.
    return { kind: 'reply', id: m.button?.payload ?? '', title: m.button?.text ?? '' };
  }
  return { kind: 'other', type: m.type ?? 'unknown' };
}
