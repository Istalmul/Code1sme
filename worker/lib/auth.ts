import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { randomToken, sha256Hex } from './crypto.js';
import type { AppEnv } from '../types.js';

export const SESSION_COOKIE = 'ol_session';
const SESSION_DAYS = 30;

export async function startSession(c: Context<AppEnv>, userId: string) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await c.var.repo.createAuthSession(await sha256Hex(token), userId, expires.toISOString());
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    expires,
  });
}

export async function endSession(c: Context<AppEnv>) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.var.repo.deleteAuthSession(await sha256Hex(token));
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

/** Loads the signed-in user and workspace, or answers 401. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ error: 'Not signed in' }, 401);
  const s = await c.var.repo.getAuthSession(await sha256Hex(token));
  if (!s || s.expires_at < new Date().toISOString()) return c.json({ error: 'Session expired' }, 401);
  const user = await c.var.repo.getUser(s.user_id);
  const workspace = user ? await c.var.repo.getWorkspace(user.workspaceId) : null;
  if (!user || !workspace) return c.json({ error: 'Not signed in' }, 401);
  c.set('user', user);
  c.set('workspace', workspace);
  await next();
};

/**
 * CSRF guard for the JSON API: state-changing requests must carry a custom header,
 * which a cross-site form or image can't send without a CORS preflight we never allow.
 */
export const requireAppHeader: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('x-orderline') !== '1') {
    return c.json({ error: 'Missing X-Orderline header' }, 403);
  }
  await next();
};
