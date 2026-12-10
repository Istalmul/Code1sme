import { log, mask } from '../lib/log.js';

export class GraphError extends Error {
  constructor(message: string, readonly status: number, readonly code?: number) {
    super(message);
  }
}

export interface GraphOptions {
  version: string;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Minimal Graph API client. Never logs tokens or message text.
 * Retries 429/5xx and network errors twice with backoff.
 */
export function createGraph(opts: GraphOptions) {
  // Wrapped so Workers never sees fetch called with a foreign `this` ("Illegal invocation").
  const doFetch: typeof fetch = opts.fetchImpl ?? ((i, init) => fetch(i, init));
  const base = `https://graph.facebook.com/${opts.version}`;

  async function call<T = any>(method: 'GET' | 'POST', path: string, token: string | null, body?: unknown, query?: Record<string, string>): Promise<T> {
    const url = new URL(`${base}/${path}`);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    if (opts.dryRun) {
      // Local development: pretend Meta accepted everything (no network calls).
      log.info({ method, path: url.pathname }, 'DRY_RUN: Graph call skipped');
      if (path.endsWith('oauth/access_token')) return { access_token: 'dry-run-token' } as T;
      if (path.endsWith('/phone_numbers')) return { data: [{ id: '100000000000000', display_phone_number: '+1 555 010 0000', verified_name: 'Test number' }] } as T;
      if (method === 'GET') return { id: path, display_phone_number: '+1 555 010 0000', verified_name: 'Test number' } as T;
      return { success: true } as T;
    }
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(url.toString(), {
          method,
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(15_000),
        });
      } catch (err) {
        if (attempt < 2) {
          await sleep(400 * 2 ** attempt);
          continue;
        }
        throw new GraphError(`Network error calling Graph API (${(err as Error).name})`, 0);
      }
      const json = (await res.json().catch(() => ({}))) as any;
      if (res.ok) return json as T;
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await sleep(400 * 2 ** attempt);
        continue;
      }
      // Graph errors carry message/code/fbtrace_id and never echo the token.
      throw new GraphError(`Graph API ${res.status}: ${json?.error?.message ?? 'unknown error'}`, res.status, json?.error?.code);
    }
  }

  return {
    call,

    async sendText(token: string, phoneNumberId: string, to: string, text: string): Promise<string | null> {
      if (opts.dryRun) {
        log.info({ to: mask(to) }, 'DRY_RUN: text not sent');
        return null;
      }
      const r = await call('POST', `${encodeURIComponent(phoneNumberId)}/messages`, token, {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { body: text.slice(0, 4096), preview_url: false },
      });
      return r?.messages?.[0]?.id ?? null;
    },

    /** Blue ticks + "typing…" bubble while the AI thinks (the indicator lasts up to 25 s). */
    async markReadWithTyping(token: string, phoneNumberId: string, waMessageId: string): Promise<void> {
      if (opts.dryRun) return;
      await call('POST', `${encodeURIComponent(phoneNumberId)}/messages`, token, {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: waMessageId,
        typing_indicator: { type: 'text' },
      }).catch((err) => log.warn({ err: (err as Error).message }, 'Typing indicator failed'));
    },

    // ---- Embedded Signup onboarding ----
    exchangeCode(appId: string, appSecret: string, code: string) {
      return call<{ access_token: string }>('GET', 'oauth/access_token', null, undefined, {
        client_id: appId,
        client_secret: appSecret,
        code,
      });
    },
    subscribeApp(token: string, wabaId: string) {
      return call('POST', `${encodeURIComponent(wabaId)}/subscribed_apps`, token);
    },
    registerPhone(token: string, phoneNumberId: string, pin: string) {
      return call('POST', `${encodeURIComponent(phoneNumberId)}/register`, token, { messaging_product: 'whatsapp', pin });
    },
    listPhoneNumbers(token: string, wabaId: string) {
      return call<{ data: Array<{ id: string; display_phone_number: string; verified_name: string }> }>(
        'GET',
        `${encodeURIComponent(wabaId)}/phone_numbers`,
        token,
        undefined,
        { fields: 'id,display_phone_number,verified_name' },
      );
    },
    getPhoneNumber(token: string, phoneNumberId: string) {
      return call<{ id: string; display_phone_number: string; verified_name: string }>(
        'GET',
        encodeURIComponent(phoneNumberId),
        token,
        undefined,
        { fields: 'id,display_phone_number,verified_name' },
      );
    },
    /** Coexistence: one-time contact and chat-history sync, must start within 24 h of onboarding. */
    syncBusinessAppData(token: string, phoneNumberId: string, syncType: 'smb_app_state_sync' | 'history') {
      return call('POST', `${encodeURIComponent(phoneNumberId)}/smb_app_data`, token, { messaging_product: 'whatsapp', sync_type: syncType });
    },
  };
}

export type Graph = ReturnType<typeof createGraph>;
