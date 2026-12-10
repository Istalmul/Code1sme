import { Hono } from 'hono';
import { z } from 'zod';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { endSession, requireAuth, startSession } from '../lib/auth.js';
import { HttpError, email, jsonBody, password } from '../lib/validate.js';
import type { AppEnv } from '../types.js';

export const auth = new Hono<AppEnv>();

const Signup = z.object({
  company: z.string().trim().min(2, 'Enter your company name').max(100),
  name: z.string().trim().max(100).optional().default(''),
  email,
  password,
});

auth.post('/signup', async (c) => {
  const b = await jsonBody(c, Signup);
  const repo = c.var.repo;
  if (await repo.getUserByEmail(b.email)) throw new HttpError(409, 'An account with this email already exists', { email: 'Already registered. Log in instead.' });
  const { workspaceId, userId } = await repo.createWorkspaceWithOwner({
    company: b.company,
    email: b.email,
    name: b.name,
    passwordHash: await hashPassword(b.password),
  });
  await repo.audit(workspaceId, userId, 'workspace.created', b.company);
  await startSession(c, userId);
  return c.json({ ok: true }, 201);
});

const Login = z.object({ email, password: z.string().min(1).max(200) });
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;

auth.post('/login', async (c) => {
  const b = await jsonBody(c, Login);
  const repo = c.var.repo;
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  if ((await repo.recentLoginFailures(`email:${b.email}`, since)) >= MAX_FAILURES || (await repo.recentLoginFailures(`ip:${ip}`, since)) >= MAX_FAILURES * 3) {
    throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  }
  const user = await repo.getUserByEmail(b.email);
  // Always run the hash so response time doesn't reveal whether the email exists.
  const ok = await verifyPassword(b.password, user?.passwordHash ?? 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  if (!user || !ok) {
    await repo.recordLoginFailure(`email:${b.email}`);
    await repo.recordLoginFailure(`ip:${ip}`);
    throw new HttpError(401, 'Wrong email or password');
  }
  await startSession(c, user.id);
  return c.json({ ok: true });
});

auth.post('/logout', async (c) => {
  await endSession(c);
  return c.json({ ok: true });
});

auth.get('/me', requireAuth, async (c) => {
  const { user, workspace, repo } = c.var;
  return c.json({
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    workspace: { id: workspace.id, name: workspace.name, aiEnabled: workspace.aiEnabled },
    escalated: await repo.countEscalated(workspace.id),
  });
});
