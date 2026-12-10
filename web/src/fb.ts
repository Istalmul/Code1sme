// Meta Embedded Signup in the browser: load the Facebook JS SDK, open Meta's popup, and
// collect both the auth code (FB.login callback) and the asset ids (postMessage event).

declare global {
  interface Window {
    FB?: any;
    fbAsyncInit?: () => void;
  }
}

export interface SignupResult {
  code: string;
  event: string;
  wabaId: string;
  phoneNumberId?: string;
  businessId?: string;
}

let sdk: Promise<void> | null = null;

function loadSdk(appId: string, version: string): Promise<void> {
  if (sdk) return sdk;
  sdk = new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve();
    };
    const s = document.createElement('script');
    s.src = 'https://connect.facebook.net/en_US/sdk.js';
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.onerror = () => {
      sdk = null;
      reject(new Error('Could not load Facebook. Check your connection or ad blocker.'));
    };
    document.body.appendChild(s);
  });
  return sdk;
}

export async function runEmbeddedSignup(appId: string, configId: string, version: string): Promise<SignupResult> {
  await loadSdk(appId, version);
  return new Promise((resolve, reject) => {
    let code: string | null = null;
    let info: { event: string; data: any } | null = null;
    let settled = false;

    const finish = () => {
      if (settled || !code || !info) return;
      settled = true;
      cleanup();
      resolve({
        code,
        event: info.event,
        wabaId: info.data.waba_id,
        phoneNumberId: info.data.phone_number_id || undefined,
        businessId: info.data.business_id || undefined,
      });
    };
    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    };

    const onMessage = (e: MessageEvent) => {
      if (!e.origin.endsWith('facebook.com')) return;
      let data: any;
      try {
        data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (data.event === 'CANCEL') {
        fail(data.data?.error_message ? `Meta: ${data.data.error_message}` : 'Signup was closed before it finished.');
      } else if (String(data.event).startsWith('FINISH') && data.data?.waba_id) {
        info = { event: data.event, data: data.data };
        finish();
      }
    };
    const cleanup = () => window.removeEventListener('message', onMessage);
    window.addEventListener('message', onMessage);

    window.FB.login(
      (response: any) => {
        if (!response?.authResponse?.code) return fail('Signup was closed before it finished.');
        code = response.authResponse.code;
        finish();
        // The session-info message normally arrives first; give it a moment if not.
        setTimeout(() => fail('Meta did not share your WhatsApp account. Please try again.'), 8000);
      },
      {
        config_id: configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {} },
      },
    );
  });
}
