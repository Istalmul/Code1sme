// Web Crypto helpers (Workers runtime and Node 20+).
const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (buf: Uint8Array) => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export const sha256 = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export const sha256Hex = async (s: string) => [...(await sha256(s))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function safeEqual(a: string, b: string): Promise<boolean> {
  return constantTimeEqual(await sha256(a), await sha256(b));
}

export const newId = () => crypto.randomUUID();
export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

// ---- Passwords: PBKDF2-SHA256 (100k iterations is the Workers runtime maximum) ----
const PBKDF2_ITERATIONS = 100_000;

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2' || !iter || !salt || !hash) return false;
  return constantTimeEqual(await pbkdf2(password, unb64(salt), Number(iter)), unb64(hash));
}

// ---- Secrets at rest: AES-256-GCM, key from the ENCRYPTION_KEY secret ----
const keyCache = new Map<string, Promise<CryptoKey>>();
function aesKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error('ENCRYPTION_KEY is not set');
  let k = keyCache.get(secret);
  if (!k) {
    // Accept a base64 32-byte key; otherwise derive one from the passphrase.
    const raw = /^[A-Za-z0-9+/]{43}=$/.test(secret) ? Promise.resolve(unb64(secret)) : sha256(secret);
    k = raw.then((bytes) => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']));
    keyCache.set(secret, k);
  }
  return k;
}

export async function encryptSecret(plain: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), enc.encode(plain));
  return `v1:${b64(iv)}:${b64(ct)}`;
}

export async function decryptSecret(stored: string, secret: string): Promise<string> {
  const [v, iv, ct] = stored.split(':');
  if (v !== 'v1' || !iv || !ct) throw new Error('Unknown secret format');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(secret), unb64(ct));
  return dec.decode(pt);
}

// ---- Meta webhook signature ----
async function hmac(secret: string, data: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
}

/** Verifies X-Hub-Signature-256 ("sha256=<hex hmac of the raw body>"). */
export async function verifySignature(rawBody: ArrayBuffer, header: string | undefined, appSecret: string): Promise<boolean> {
  if (!header?.startsWith('sha256=')) return false;
  const hex = header.slice(7);
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const given = new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  return constantTimeEqual(given, await hmac(appSecret, rawBody));
}

export async function hmacHex(secret: string, body: string): Promise<string> {
  return [...(await hmac(secret, enc.encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
