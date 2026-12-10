import type { Config, Env } from '../env.js';
import type { Document, Repo } from '../db/repo.js';
import { newId } from '../lib/crypto.js';
import { log } from '../lib/log.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.csv', '.html'];
const CHUNK_CHARS = 900;
const CHUNK_OVERLAP = 120;
const EMBED_BATCH = 50;

/** Splits text into overlapping chunks on paragraph and sentence boundaries. */
export function chunkText(text: string): string[] {
  const clean = text.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  const paras = clean.split(/\n\n+/);
  const chunks: string[] = [];
  let cur = '';
  const push = () => {
    if (cur.trim()) chunks.push(cur.trim());
    cur = cur.length > CHUNK_OVERLAP ? cur.slice(-CHUNK_OVERLAP) : '';
  };
  for (const p of paras) {
    if (p.length > CHUNK_CHARS) {
      for (const s of p.split(/(?<=[.!?])\s+/)) {
        if ((cur + ' ' + s).length > CHUNK_CHARS) push();
        cur += (cur ? ' ' : '') + s;
      }
    } else {
      if ((cur + '\n\n' + p).length > CHUNK_CHARS) push();
      cur += (cur ? '\n\n' : '') + p;
    }
  }
  if (cur.trim() && !chunks.at(-1)?.endsWith(cur.trim())) chunks.push(cur.trim());
  return chunks;
}

export interface KnowledgeDeps {
  env: Env;
  config: Config;
  repo: Repo;
}

const useVectors = (d: KnowledgeDeps) => d.config.AI_MODE === 'workers-ai' && !!d.env.VECTORIZE;

async function embed(d: KnowledgeDeps, texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const res = (await d.env.AI.run(d.config.EMBEDDING_MODEL as any, { text: texts.slice(i, i + EMBED_BATCH) })) as unknown as { data: number[][] };
    out.push(...res.data);
  }
  return out;
}

/** Converts a stored document to text. Plain-text formats are read directly; the rest go through Workers AI toMarkdown. */
async function extractText(d: KnowledgeDeps, doc: Document): Promise<string> {
  if (doc.kind === 'answer') {
    const obj = await d.env.FILES.get(doc.r2Key!);
    return obj ? await obj.text() : '';
  }
  const obj = doc.r2Key ? await d.env.FILES.get(doc.r2Key) : null;
  if (!obj) throw new Error('Stored file is missing');
  const name = doc.kind === 'url' ? 'page.html' : doc.name;
  const lower = name.toLowerCase();
  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv')) return obj.text();
  if (d.config.AI_MODE === 'mock') {
    if (lower.endsWith('.html')) return htmlToText(await obj.text());
    throw new Error('PDF and Word files need Workers AI (AI_MODE=workers-ai)');
  }
  const blob = new Blob([await obj.arrayBuffer()], { type: doc.mimeType ?? 'application/octet-stream' });
  const host = doc.sourceUrl ? new URL(doc.sourceUrl).hostname : undefined;
  const res = (await (d.env.AI as any).toMarkdown(
    { name, blob },
    host ? { conversionOptions: { html: { hostname: host } } } : undefined,
  )) as { format: string; data?: string; error?: string };
  if (res.format === 'error' || !res.data) throw new Error(res.error ?? 'Could not read this file');
  return res.data;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

/** Extract → chunk → embed → index. Safe to re-run: replaces the document's previous chunks. */
export async function ingestDocument(d: KnowledgeDeps, documentId: string): Promise<void> {
  const doc = await d.repo.getDocumentById(documentId);
  if (!doc) return;
  if (!(await d.repo.claimDocument(documentId))) return;
  try {
    const text = await extractText(d, doc);
    await d.repo.setDocumentProgress(doc.id, { progress: 35 });
    const pieces = chunkText(text);
    if (!pieces.length) throw new Error('No readable text found');
    if (pieces.length > 1500) throw new Error('Document is too long (over ~1.3M characters)');

    const oldIds = (await d.repo.db.prepare('SELECT id FROM chunks WHERE document_id = ?').bind(doc.id).all<{ id: string }>()).results.map((r) => r.id);
    const chunks = pieces.map((t, idx) => ({ id: newId(), idx, text: `${doc.name}\n${t}` }));
    await d.repo.replaceChunks(doc.workspaceId, doc.id, chunks);
    await d.repo.setDocumentProgress(doc.id, { progress: 60 });

    if (useVectors(d)) {
      const vectors = await embed(d, chunks.map((c) => c.text));
      await d.repo.setDocumentProgress(doc.id, { progress: 85 });
      for (let i = 0; i < chunks.length; i += 500) {
        await d.env.VECTORIZE!.upsert(
          chunks.slice(i, i + 500).map((c, j) => ({
            id: c.id,
            values: vectors[i + j]!,
            namespace: doc.workspaceId, // tenant isolation: queries only ever search their own namespace
            metadata: { documentId: doc.id },
          })),
        );
      }
      if (oldIds.length) await d.env.VECTORIZE!.deleteByIds(oldIds);
    }
    await d.repo.setDocumentProgress(doc.id, { status: 'indexed', progress: 100, error: null, chunkCount: chunks.length });
    log.info({ documentId: doc.id, chunks: chunks.length }, 'Document indexed');
  } catch (err) {
    log.error({ documentId: doc.id, err: (err as Error).message }, 'Document indexing failed');
    await d.repo.setDocumentProgress(doc.id, { status: 'failed', progress: 100, error: (err as Error).message.slice(0, 300) });
  }
}

export async function removeVectors(d: KnowledgeDeps, ids: string[]) {
  if (ids.length && useVectors(d)) await d.env.VECTORIZE!.deleteByIds(ids);
}

export interface Passage {
  id: string;
  text: string;
  source: string;
  score: number;
}

const STOP = new Set('a an and are be can do does for from have how i in is it me my of on or our please the to we what when where which who will with you your'.split(' '));
const terms = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter((t) => t.length > 1 && !STOP.has(t)) ?? [];

/** Finds the knowledge passages most relevant to a customer's question. */
export async function retrieve(d: KnowledgeDeps, workspaceId: string, query: string, k = 5): Promise<Passage[]> {
  if (useVectors(d)) {
    const [vec] = await embed(d, [query]);
    const res = await d.env.VECTORIZE!.query(vec!, { topK: k, namespace: workspaceId });
    const matches = res.matches.filter((m) => m.score >= 0.55);
    const rows = await d.repo.getChunks(workspaceId, matches.map((m) => m.id));
    const byId = new Map(rows.map((r) => [r.id, r]));
    return matches.flatMap((m) => {
      const r = byId.get(m.id);
      return r ? [{ id: r.id, text: r.text, source: r.name, score: m.score }] : [];
    });
  }
  // Keyword fallback: term overlap, good enough for local development and tests.
  const q = new Set(terms(query));
  if (!q.size) return [];
  const rows = await d.repo.allChunks(workspaceId);
  return rows
    .map((r) => {
      const t = terms(r.text);
      const hits = t.filter((w) => q.has(w)).length;
      return { id: r.id, text: r.text, source: r.name, score: hits / Math.sqrt(t.length + 1) };
    })
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
