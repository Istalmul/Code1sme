import { Hono } from 'hono';
import { z } from 'zod';
import { ALLOWED_EXTENSIONS, MAX_UPLOAD_BYTES, ingestDocument, removeVectors } from '../ai/knowledge.js';
import { generateReply } from '../ai/responder.js';
import { HttpError, jsonBody } from '../lib/validate.js';
import type { AppEnv } from '../types.js';

export const knowledge = new Hono<AppEnv>();

const deps = (c: any) => ({ env: c.env, config: c.var.config, repo: c.var.repo });
const ingestLater = (c: any, id: string) => c.executionCtx.waitUntil(ingestDocument(deps(c), id));

knowledge.get('/documents', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 100);
  const docs = await c.var.repo.listDocuments(c.var.workspace.id, q || undefined);
  return c.json({ documents: docs.map(({ r2Key, workspaceId, ...d }) => d) });
});

knowledge.post('/upload', async (c) => {
  const { repo, workspace, user } = c.var;
  const len = Number(c.req.header('content-length') ?? 0);
  if (len > MAX_UPLOAD_BYTES + 64 * 1024) throw new HttpError(413, 'Files can be up to 10 MB');
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) throw new HttpError(400, 'Choose a file to upload');
  const name = file.name.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 120) || 'document';
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) throw new HttpError(400, `Supported files: ${ALLOWED_EXTENSIONS.join(', ')}`);
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, 'Files can be up to 10 MB');
  if (file.size === 0) throw new HttpError(400, 'This file is empty');

  const key = `${workspace.id}/${crypto.randomUUID()}${ext}`;
  await c.env.FILES.put(key, file.stream(), { httpMetadata: { contentType: file.type || 'application/octet-stream' } });
  const id = await repo.createDocument({ workspaceId: workspace.id, kind: 'file', name, mimeType: file.type || null, sizeBytes: file.size, r2Key: key, createdBy: user.id });
  await repo.audit(workspace.id, user.id, 'knowledge.uploaded', name);
  ingestLater(c, id);
  return c.json({ id }, 201);
});

const UrlImport = z.object({ url: z.string().trim().url('Enter a full web address, starting with https://').max(2000) });

knowledge.post('/url', async (c) => {
  const { repo, workspace, user } = c.var;
  const { url } = await jsonBody(c, UrlImport);
  const u = new URL(url);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new HttpError(400, 'Only web pages can be imported');
  let res: Response;
  try {
    res = await fetch(u.toString(), { headers: { 'User-Agent': 'OrderlineBot/1.0 (+knowledge import)' }, redirect: 'follow', signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new HttpError(400, 'Could not reach that page');
  }
  if (!res.ok) throw new HttpError(400, `That page answered with HTTP ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (!/text\/html|text\/plain|application\/xhtml/.test(type)) throw new HttpError(400, 'That address is not a web page');
  const body = await res.arrayBuffer();
  if (body.byteLength > 5 * 1024 * 1024) throw new HttpError(413, 'That page is larger than 5 MB');

  const key = `${workspace.id}/${crypto.randomUUID()}.html`;
  await c.env.FILES.put(key, body, { httpMetadata: { contentType: type } });
  const id = await repo.createDocument({ workspaceId: workspace.id, kind: 'url', name: u.hostname + (u.pathname === '/' ? '' : u.pathname), sourceUrl: u.toString(), mimeType: 'text/html', sizeBytes: body.byteLength, r2Key: key, createdBy: user.id });
  await repo.audit(workspace.id, user.id, 'knowledge.url_imported', u.toString());
  ingestLater(c, id);
  return c.json({ id }, 201);
});

knowledge.post('/documents/:id/reindex', async (c) => {
  const doc = await c.var.repo.getDocument(c.var.workspace.id, c.req.param('id'));
  if (!doc) throw new HttpError(404, 'Document not found');
  await c.var.repo.db.prepare('UPDATE documents SET attempts = 0, status = ?, progress = 5, error = NULL WHERE id = ?').bind('processing', doc.id).run();
  ingestLater(c, doc.id);
  return c.json({ ok: true });
});

knowledge.delete('/documents/:id', async (c) => {
  const { repo, workspace, user } = c.var;
  const doc = await repo.getDocument(workspace.id, c.req.param('id'));
  if (!doc) throw new HttpError(404, 'Document not found');
  const chunkIds = await repo.deleteDocument(workspace.id, doc.id);
  if (doc.r2Key) await c.env.FILES.delete(doc.r2Key);
  await removeVectors(deps(c), chunkIds);
  await repo.audit(workspace.id, user.id, 'knowledge.deleted', doc.name);
  return c.json({ ok: true });
});

// ---- Knowledge Updates: questions the AI couldn't answer ----
knowledge.get('/gaps', async (c) => c.json({ gaps: await c.var.repo.listGaps(c.var.workspace.id) }));

const Answer = z.object({
  question: z.string().trim().min(3).max(500).optional(),
  answer: z.string().trim().min(2, 'Write the answer').max(4000),
});

/** Saves an answer as a small knowledge document so the AI can use it next time. */
async function saveAnswer(c: any, question: string, answer: string) {
  const { repo, workspace, user } = c.var;
  const key = `${workspace.id}/${crypto.randomUUID()}.txt`;
  const text = `Question: ${question}\nAnswer: ${answer}`;
  await c.env.FILES.put(key, text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
  const id = await repo.createDocument({ workspaceId: workspace.id, kind: 'answer', name: `Answer: ${question.slice(0, 80)}`, mimeType: 'text/plain', sizeBytes: text.length, r2Key: key, createdBy: user.id });
  await repo.audit(workspace.id, user.id, 'knowledge.answer_added', question.slice(0, 80));
  ingestLater(c, id);
  return id;
}

knowledge.post('/answers', async (c) => {
  const b = await jsonBody(c, Answer.required({ question: true }));
  return c.json({ id: await saveAnswer(c, b.question, b.answer) }, 201);
});

knowledge.post('/gaps/:id/answer', async (c) => {
  const gap = await c.var.repo.getGap(c.var.workspace.id, c.req.param('id'));
  if (!gap) throw new HttpError(404, 'Question not found');
  const b = await jsonBody(c, Answer);
  const id = await saveAnswer(c, b.question ?? gap.question, b.answer);
  await c.var.repo.closeGap(c.var.workspace.id, gap.id, 'answered', id);
  return c.json({ id });
});

knowledge.post('/gaps/:id/dismiss', async (c) => {
  const gap = await c.var.repo.getGap(c.var.workspace.id, c.req.param('id'));
  if (!gap) throw new HttpError(404, 'Question not found');
  await c.var.repo.closeGap(c.var.workspace.id, gap.id, 'dismissed', null);
  return c.json({ ok: true });
});

/** "Try your AI": preview an answer without sending anything to WhatsApp. */
knowledge.post('/test', async (c) => {
  const { question } = await jsonBody(c, z.object({ question: z.string().trim().min(2).max(500) }));
  const now = new Date().toISOString();
  const reply = await generateReply(deps(c), c.var.workspace, question, [
    { id: 0, conversationId: '', direction: 'in', sender: 'customer', waMessageId: null, body: question, status: 'received', responseMs: null, createdAt: now },
  ], null);
  return c.json(reply);
});
