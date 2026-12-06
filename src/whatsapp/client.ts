import type { Outbound } from './types.js';
import type { Logger } from '../log.js';

export interface Credentials {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
}

export interface SendResult {
  waMessageId: string | null;
}

export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
  ) {
    super(message);
  }
}


/**
 * Thin Cloud API client. Never logs the token or message bodies.
 * dryRun=true logs the message shape and skips the HTTP call.
 */
export function createWhatsAppClient(opts: { dryRun: boolean; log: Logger; fetchImpl?: typeof fetch }) {
  // Wrapped so Workers never sees fetch called with a foreign `this` ("Illegal invocation").
  const doFetch: typeof fetch = opts.fetchImpl ?? ((input, init) => fetch(input, init));

  async function post(creds: Credentials, to: string, payload: Record<string, unknown>): Promise<SendResult> {
    if (opts.dryRun) {
      opts.log.info({ to: mask(to), type: payload.type }, 'DRY_RUN: message not sent');
      return { waMessageId: null };
    }
    if (!creds.accessToken || !creds.phoneNumberId) {
      throw new WhatsAppApiError('WhatsApp credentials are not configured', 0);
    }
    const url = `https://graph.facebook.com/${creds.apiVersion}/${encodeURIComponent(creds.phoneNumberId)}/messages`;
    const body = JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload });

    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${creds.accessToken}`, 'Content-Type': 'application/json' },
          body,
          signal: AbortSignal.timeout(10_000),
        });
      } catch (err) {
        if (attempt < 2) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        throw new WhatsAppApiError(`Network error calling Graph API: ${(err as Error).name}`, 0);
      }

      const json = (await res.json().catch(() => ({}))) as any;
      if (res.ok) return { waMessageId: json?.messages?.[0]?.id ?? null };

      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < 2) {
        opts.log.warn({ status: res.status, attempt }, 'Graph API retryable error');
        await sleep(500 * 2 ** attempt);
        continue;
      }
      // Graph errors contain a message/code/fbtrace_id but never echo the token.
      const e = json?.error ?? {};
      throw new WhatsAppApiError(`Graph API ${res.status}: ${e.message ?? 'unknown error'}`, res.status, e.code);
    }
  }

  function sendText(creds: Credentials, to: string, text: string) {
    return post(creds, to, { type: 'text', text: { body: text, preview_url: false } });
  }

  function sendButtons(
    creds: Credentials,
    to: string,
    text: string,
    buttons: Array<{ id: string; title: string }>,
    extra: { header?: string; footer?: string } = {},
  ) {
    if (buttons.length < 1 || buttons.length > 3) throw new Error('Reply buttons: 1 to 3 allowed');
    return post(creds, to, {
      type: 'interactive',
      interactive: {
        type: 'button',
        ...(extra.header ? { header: { type: 'text', text: extra.header } } : {}),
        body: { text },
        ...(extra.footer ? { footer: { text: extra.footer } } : {}),
        action: { buttons: buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
      },
    });
  }

  function sendList(
    creds: Credentials,
    to: string,
    text: string,
    button: string,
    sections: Array<{ title?: string; rows: Array<{ id: string; title: string; description?: string }> }>,
    extra: { header?: string; footer?: string } = {},
  ) {
    const rowCount = sections.reduce((n, s) => n + s.rows.length, 0);
    if (rowCount < 1 || rowCount > 10) throw new Error('List messages: 1 to 10 rows total');
    return post(creds, to, {
      type: 'interactive',
      interactive: {
        type: 'list',
        ...(extra.header ? { header: { type: 'text', text: extra.header } } : {}),
        body: { text },
        ...(extra.footer ? { footer: { text: extra.footer } } : {}),
        action: {
          button,
          // Section titles are required by the API only when there is more than one section.
          sections: sections.map((s) => ({ ...(s.title ? { title: s.title } : {}), rows: s.rows })),
        },
      },
    });
  }

  function send(creds: Credentials, to: string, m: Outbound): Promise<SendResult> {
    switch (m.kind) {
      case 'text':
        return sendText(creds, to, m.text);
      case 'buttons':
        return sendButtons(creds, to, m.text, m.buttons, m);
      case 'list':
        return sendList(creds, to, m.text, m.button, m.sections, m);
    }
  }

  return { sendText, sendButtons, sendList, send };
}

export type WhatsAppClient = ReturnType<typeof createWhatsAppClient>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Keep the last 4 digits of a phone number for logs. */
export const mask = (phone: string) => (phone.length > 4 ? `***${phone.slice(-4)}` : '***');
