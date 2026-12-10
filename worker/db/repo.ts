import { newId } from '../lib/crypto.js';

// All SQL lives here. D1 is SQLite; the queries avoid SQLite-only features where practical.

export const now = () => new Date().toISOString();

export interface Workspace { id: string; name: string; aiEnabled: boolean; aiInstructions: string; createdAt: string }
export interface User { id: string; workspaceId: string; email: string; name: string; role: string; passwordHash: string }
export interface Channel {
  id: string; workspaceId: string; type: string; status: string; businessId: string | null; wabaId: string | null;
  phoneNumberId: string | null; displayPhone: string | null; verifiedName: string | null; accessTokenEnc: string;
  connectedVia: string; createdAt: string; updatedAt: string;
}
export interface Conversation {
  id: string; workspaceId: string; channelId: string; contactId: string; status: 'open' | 'escalated' | 'resolved';
  aiPaused: boolean; wasEscalated: boolean; unread: number; lastMessage: string; lastMessageAt: string;
  lastCustomerAt: string | null; createdAt: string; resolvedAt: string | null;
  contactName?: string; contactWaId?: string;
}
export interface Message {
  id: number; conversationId: string; direction: 'in' | 'out'; sender: 'customer' | 'ai' | 'agent' | 'system';
  waMessageId: string | null; body: string; status: string; responseMs: number | null; createdAt: string;
}
export interface Document {
  id: string; workspaceId: string; kind: 'file' | 'url' | 'answer'; name: string; sourceUrl: string | null; mimeType: string | null;
  sizeBytes: number; r2Key: string | null; status: 'processing' | 'indexed' | 'failed'; progress: number; error: string | null;
  chunkCount: number; createdAt: string; updatedAt: string;
}
export interface Gap { id: string; conversationId: string | null; question: string; status: string; answerDocId: string | null; createdAt: string }

const ws = (r: any): Workspace => ({ id: r.id, name: r.name, aiEnabled: r.ai_enabled === 1, aiInstructions: r.ai_instructions, createdAt: r.created_at });
const user = (r: any): User => ({ id: r.id, workspaceId: r.workspace_id, email: r.email, name: r.name, role: r.role, passwordHash: r.password_hash });
const channel = (r: any): Channel => ({
  id: r.id, workspaceId: r.workspace_id, type: r.type, status: r.status, businessId: r.business_id, wabaId: r.waba_id,
  phoneNumberId: r.phone_number_id, displayPhone: r.display_phone, verifiedName: r.verified_name, accessTokenEnc: r.access_token_enc,
  connectedVia: r.connected_via, createdAt: r.created_at, updatedAt: r.updated_at,
});
const conv = (r: any): Conversation => ({
  id: r.id, workspaceId: r.workspace_id, channelId: r.channel_id, contactId: r.contact_id, status: r.status,
  aiPaused: r.ai_paused === 1, wasEscalated: r.was_escalated === 1, unread: r.unread, lastMessage: r.last_message,
  lastMessageAt: r.last_message_at, lastCustomerAt: r.last_customer_at, createdAt: r.created_at, resolvedAt: r.resolved_at,
  ...(r.contact_name !== undefined ? { contactName: r.contact_name, contactWaId: r.contact_wa_id } : {}),
});
const msg = (r: any): Message => ({
  id: r.id, conversationId: r.conversation_id, direction: r.direction, sender: r.sender, waMessageId: r.wa_message_id,
  body: r.body, status: r.status, responseMs: r.response_ms, createdAt: r.created_at,
});
const doc = (r: any): Document => ({
  id: r.id, workspaceId: r.workspace_id, kind: r.kind, name: r.name, sourceUrl: r.source_url, mimeType: r.mime_type,
  sizeBytes: r.size_bytes, r2Key: r.r2_key, status: r.status, progress: r.progress, error: r.error, chunkCount: r.chunk_count,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

export function createRepo(db: D1Database) {
  const one = <T = any>(sql: string, ...a: unknown[]) => db.prepare(sql).bind(...a).first<T>();
  const all = async <T = any>(sql: string, ...a: unknown[]) => (await db.prepare(sql).bind(...a).all<T>()).results;
  const run = (sql: string, ...a: unknown[]) => db.prepare(sql).bind(...a).run();

  return {
    db,

    // ---------- workspaces & users ----------
    async createWorkspaceWithOwner(p: { company: string; email: string; name: string; passwordHash: string }) {
      const wsId = newId();
      const userId = newId();
      const ts = now();
      await db.batch([
        db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').bind(wsId, p.company, ts),
        db.prepare('INSERT INTO users (id, workspace_id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(userId, wsId, p.email, p.name, p.passwordHash, 'owner', ts),
      ]);
      return { workspaceId: wsId, userId };
    },
    async getWorkspace(id: string) {
      const r = await one('SELECT * FROM workspaces WHERE id = ?', id);
      return r ? ws(r) : null;
    },
    async updateWorkspace(id: string, p: { name: string; aiEnabled: boolean; aiInstructions: string }) {
      await run('UPDATE workspaces SET name = ?, ai_enabled = ?, ai_instructions = ? WHERE id = ?', p.name, p.aiEnabled ? 1 : 0, p.aiInstructions, id);
    },
    async getUserByEmail(email: string) {
      const r = await one('SELECT * FROM users WHERE email = ?', email.toLowerCase());
      return r ? user(r) : null;
    },
    async getUser(id: string) {
      const r = await one('SELECT * FROM users WHERE id = ?', id);
      return r ? user(r) : null;
    },

    // ---------- auth sessions ----------
    async createAuthSession(tokenHash: string, userId: string, expiresAt: string) {
      await run('INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', tokenHash, userId, expiresAt, now());
    },
    async getAuthSession(tokenHash: string) {
      return one<{ user_id: string; expires_at: string }>('SELECT user_id, expires_at FROM auth_sessions WHERE token_hash = ?', tokenHash);
    },
    async deleteAuthSession(tokenHash: string) {
      await run('DELETE FROM auth_sessions WHERE token_hash = ?', tokenHash);
    },
    async recordLoginFailure(key: string) {
      await run('INSERT INTO login_attempts (key, created_at) VALUES (?, ?)', key, now());
    },
    async recentLoginFailures(key: string, sinceIso: string) {
      return (await one<{ n: number }>('SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND created_at > ?', key, sinceIso))?.n ?? 0;
    },

    // ---------- audit ----------
    async audit(workspaceId: string, userId: string | null, action: string, detail = '') {
      await run('INSERT INTO audit_log (workspace_id, user_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)', workspaceId, userId, action, detail, now());
    },
    async auditLog(workspaceId: string, limit = 50) {
      return all<{ id: number; action: string; detail: string; created_at: string; user_email: string | null }>(
        `SELECT a.id, a.action, a.detail, a.created_at, u.email AS user_email FROM audit_log a
         LEFT JOIN users u ON u.id = a.user_id WHERE a.workspace_id = ? ORDER BY a.id DESC LIMIT ?`,
        workspaceId, limit,
      );
    },

    // ---------- channels ----------
    async listChannels(workspaceId: string) {
      return (await all('SELECT * FROM channels WHERE workspace_id = ? ORDER BY created_at', workspaceId)).map(channel);
    },
    async getChannel(id: string) {
      const r = await one('SELECT * FROM channels WHERE id = ?', id);
      return r ? channel(r) : null;
    },
    async getChannelByPhoneNumberId(phoneNumberId: string) {
      const r = await one("SELECT * FROM channels WHERE phone_number_id = ? AND status = 'connected'", phoneNumberId);
      return r ? channel(r) : null;
    },
    /** Upsert by phone number: reconnecting a number moves it to this workspace with fresh credentials. */
    async saveWhatsAppChannel(p: {
      workspaceId: string; businessId: string | null; wabaId: string | null; phoneNumberId: string; displayPhone: string | null;
      verifiedName: string | null; accessTokenEnc: string; connectedVia: string; twoStepPinEnc?: string | null;
    }) {
      const ts = now();
      const existing = await one<{ id: string }>('SELECT id FROM channels WHERE phone_number_id = ?', p.phoneNumberId);
      if (existing) {
        await run(
          `UPDATE channels SET workspace_id = ?, status = 'connected', business_id = ?, waba_id = ?, display_phone = ?, verified_name = ?,
           access_token_enc = ?, connected_via = ?, two_step_pin_enc = COALESCE(?, two_step_pin_enc), updated_at = ? WHERE id = ?`,
          p.workspaceId, p.businessId, p.wabaId, p.displayPhone, p.verifiedName, p.accessTokenEnc, p.connectedVia, p.twoStepPinEnc ?? null, ts, existing.id,
        );
        return existing.id;
      }
      const id = newId();
      await run(
        `INSERT INTO channels (id, workspace_id, type, status, business_id, waba_id, phone_number_id, display_phone, verified_name,
         access_token_enc, connected_via, two_step_pin_enc, created_at, updated_at) VALUES (?, ?, 'whatsapp', 'connected', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, p.workspaceId, p.businessId, p.wabaId, p.phoneNumberId, p.displayPhone, p.verifiedName, p.accessTokenEnc, p.connectedVia, p.twoStepPinEnc ?? null, ts, ts,
      );
      return id;
    },
    async disconnectChannel(workspaceId: string, id: string) {
      await run("UPDATE channels SET status = 'disconnected', access_token_enc = '', updated_at = ? WHERE id = ? AND workspace_id = ?", now(), id, workspaceId);
    },

    // ---------- connect links ----------
    async createConnectLink(tokenHash: string, workspaceId: string, userId: string, expiresAt: string) {
      await run('INSERT INTO connect_links (token_hash, workspace_id, created_by, expires_at) VALUES (?, ?, ?, ?)', tokenHash, workspaceId, userId, expiresAt);
    },
    async getConnectLink(tokenHash: string) {
      return one<{ workspace_id: string; created_by: string; expires_at: string; used_at: string | null }>(
        'SELECT workspace_id, created_by, expires_at, used_at FROM connect_links WHERE token_hash = ?', tokenHash,
      );
    },
    async useConnectLink(tokenHash: string) {
      const r = await run('UPDATE connect_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL', now(), tokenHash);
      return r.meta.changes === 1;
    },

    // ---------- contacts & conversations ----------
    async upsertContact(workspaceId: string, channelId: string, waId: string, name: string | null) {
      const id = newId();
      await run(
        `INSERT INTO contacts (id, workspace_id, channel_id, wa_id, name, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (channel_id, wa_id) DO UPDATE SET name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE contacts.name END`,
        id, workspaceId, channelId, waId, name ?? '', now(),
      );
      return (await one<{ id: string; name: string }>('SELECT id, name FROM contacts WHERE channel_id = ? AND wa_id = ?', channelId, waId))!;
    },
    async latestConversationForContact(contactId: string) {
      const r = await one('SELECT * FROM conversations WHERE contact_id = ? ORDER BY created_at DESC LIMIT 1', contactId);
      return r ? conv(r) : null;
    },
    async createConversation(workspaceId: string, channelId: string, contactId: string) {
      const id = newId();
      const ts = now();
      await run(
        'INSERT INTO conversations (id, workspace_id, channel_id, contact_id, status, last_message_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, workspaceId, channelId, contactId, 'open', ts, ts,
      );
      return (await this.getConversation(workspaceId, id))!;
    },
    async getConversation(workspaceId: string, id: string) {
      const r = await one(
        `SELECT c.*, k.name AS contact_name, k.wa_id AS contact_wa_id FROM conversations c
         JOIN contacts k ON k.id = c.contact_id WHERE c.id = ? AND c.workspace_id = ?`, id, workspaceId,
      );
      return r ? conv(r) : null;
    },
    async listConversations(workspaceId: string, p: { status?: string; q?: string; limit: number; before?: string }) {
      const where = ['c.workspace_id = ?'];
      const args: unknown[] = [workspaceId];
      if (p.status === 'escalated' || p.status === 'resolved' || p.status === 'open') {
        where.push('c.status = ?');
        args.push(p.status);
      }
      if (p.q) {
        where.push('(k.name LIKE ? OR k.wa_id LIKE ? OR c.last_message LIKE ?)');
        const like = `%${p.q.replace(/[%_]/g, '')}%`;
        args.push(like, like, like);
      }
      if (p.before) {
        where.push('c.last_message_at < ?');
        args.push(p.before);
      }
      args.push(p.limit);
      return (
        await all(
          `SELECT c.*, k.name AS contact_name, k.wa_id AS contact_wa_id FROM conversations c JOIN contacts k ON k.id = c.contact_id
           WHERE ${where.join(' AND ')} ORDER BY c.last_message_at DESC LIMIT ?`, ...args,
        )
      ).map(conv);
    },
    async updateConversation(id: string, p: Partial<{ status: string; aiPaused: boolean; wasEscalated: boolean; unread: number; resolvedAt: string | null }>) {
      const sets: string[] = [];
      const args: unknown[] = [];
      if (p.status !== undefined) { sets.push('status = ?'); args.push(p.status); }
      if (p.aiPaused !== undefined) { sets.push('ai_paused = ?'); args.push(p.aiPaused ? 1 : 0); }
      if (p.wasEscalated !== undefined) { sets.push('was_escalated = ?'); args.push(p.wasEscalated ? 1 : 0); }
      if (p.unread !== undefined) { sets.push('unread = ?'); args.push(p.unread); }
      if (p.resolvedAt !== undefined) { sets.push('resolved_at = ?'); args.push(p.resolvedAt); }
      if (!sets.length) return;
      args.push(id);
      await run(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`, ...args);
    },
    async countEscalated(workspaceId: string) {
      return (await one<{ n: number }>("SELECT COUNT(*) AS n FROM conversations WHERE workspace_id = ? AND status = 'escalated'", workspaceId))?.n ?? 0;
    },
    /** Quiet conversations the AI handled are marked resolved by the cron. */
    async autoResolveIdle(olderThanIso: string) {
      const r = await run(
        "UPDATE conversations SET status = 'resolved', resolved_at = ? WHERE status = 'open' AND last_message_at < ?", now(), olderThanIso,
      );
      return r.meta.changes;
    },

    // ---------- messages ----------
    async addMessage(p: {
      conversationId: string; workspaceId: string; direction: 'in' | 'out'; sender: Message['sender']; waMessageId: string | null;
      body: string; status?: string; responseMs?: number | null;
    }) {
      const ts = now();
      const preview = p.body.slice(0, 200);
      await db.batch([
        db.prepare(
          `INSERT INTO messages (conversation_id, workspace_id, direction, sender, wa_message_id, body, status, response_ms, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(p.conversationId, p.workspaceId, p.direction, p.sender, p.waMessageId, p.body, p.status ?? (p.direction === 'in' ? 'received' : 'sent'), p.responseMs ?? null, ts),
        p.direction === 'in'
          ? db.prepare('UPDATE conversations SET last_message = ?, last_message_at = ?, last_customer_at = ?, unread = unread + 1 WHERE id = ?')
              .bind(preview, ts, ts, p.conversationId)
          : db.prepare('UPDATE conversations SET last_message = ?, last_message_at = ? WHERE id = ?').bind(preview, ts, p.conversationId),
      ]);
    },
    async listMessages(conversationId: string, limit = 200) {
      return (await all('SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id', conversationId, limit)).map(msg);
    },
    async markProcessed(waMessageId: string) {
      const r = await run('INSERT INTO processed_messages (wa_message_id, received_at) VALUES (?, ?) ON CONFLICT (wa_message_id) DO NOTHING', waMessageId, now());
      return r.meta.changes === 1;
    },
    async pruneProcessed(olderThanIso: string) {
      await run('DELETE FROM processed_messages WHERE received_at < ?', olderThanIso);
      await run('DELETE FROM login_attempts WHERE created_at < ?', olderThanIso);
      await run('DELETE FROM auth_sessions WHERE expires_at < ?', now());
    },

    // ---------- knowledge ----------
    async createDocument(p: { workspaceId: string; kind: Document['kind']; name: string; sourceUrl?: string | null; mimeType?: string | null; sizeBytes?: number; r2Key?: string | null; createdBy: string | null }) {
      const id = newId();
      const ts = now();
      await run(
        `INSERT INTO documents (id, workspace_id, kind, name, source_url, mime_type, size_bytes, r2_key, status, progress, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processing', 5, ?, ?, ?)`,
        id, p.workspaceId, p.kind, p.name, p.sourceUrl ?? null, p.mimeType ?? null, p.sizeBytes ?? 0, p.r2Key ?? null, p.createdBy, ts, ts,
      );
      return id;
    },
    async setDocumentProgress(id: string, p: { status?: Document['status']; progress?: number; error?: string | null; chunkCount?: number }) {
      await run(
        `UPDATE documents SET status = COALESCE(?, status), progress = COALESCE(?, progress), error = ?, chunk_count = COALESCE(?, chunk_count), updated_at = ? WHERE id = ?`,
        p.status ?? null, p.progress ?? null, p.error ?? null, p.chunkCount ?? null, now(), id,
      );
    },
    async claimDocument(id: string) {
      const r = await run("UPDATE documents SET attempts = attempts + 1, status = 'processing', updated_at = ? WHERE id = ?", now(), id);
      return r.meta.changes === 1;
    },
    /** Documents whose processing stalled (e.g. the Worker hit its time limit): retried by the cron. */
    async stalledDocuments(olderThanIso: string) {
      return (await all("SELECT * FROM documents WHERE status = 'processing' AND updated_at < ? AND attempts < 3 LIMIT 10", olderThanIso)).map(doc);
    },
    async failStalledDocuments(olderThanIso: string) {
      await run("UPDATE documents SET status = 'failed', error = 'Processing timed out', updated_at = ? WHERE status = 'processing' AND updated_at < ? AND attempts >= 3", now(), olderThanIso);
    },
    async getDocumentById(id: string) {
      const r = await one('SELECT * FROM documents WHERE id = ?', id);
      return r ? doc(r) : null;
    },
    async getDocument(workspaceId: string, id: string) {
      const r = await one('SELECT * FROM documents WHERE id = ? AND workspace_id = ?', id, workspaceId);
      return r ? doc(r) : null;
    },
    async listDocuments(workspaceId: string, q?: string) {
      if (q) {
        const like = `%${q.replace(/[%_]/g, '')}%`;
        return (await all('SELECT * FROM documents WHERE workspace_id = ? AND name LIKE ? ORDER BY created_at DESC LIMIT 200', workspaceId, like)).map(doc);
      }
      return (await all('SELECT * FROM documents WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 200', workspaceId)).map(doc);
    },
    async deleteDocument(workspaceId: string, id: string) {
      const ids = (await all<{ id: string }>('SELECT id FROM chunks WHERE document_id = ? AND workspace_id = ?', id, workspaceId)).map((r) => r.id);
      await run('DELETE FROM documents WHERE id = ? AND workspace_id = ?', id, workspaceId);
      return ids;
    },
    async replaceChunks(workspaceId: string, documentId: string, chunks: Array<{ id: string; idx: number; text: string }>) {
      const stmts = [db.prepare('DELETE FROM chunks WHERE document_id = ?').bind(documentId)];
      for (const c of chunks) {
        stmts.push(db.prepare('INSERT INTO chunks (id, document_id, workspace_id, idx, text) VALUES (?, ?, ?, ?, ?)').bind(c.id, documentId, workspaceId, c.idx, c.text));
      }
      await db.batch(stmts);
    },
    async getChunks(workspaceId: string, ids: string[]) {
      if (!ids.length) return [];
      const ph = ids.map(() => '?').join(',');
      return all<{ id: string; text: string; document_id: string; name: string }>(
        `SELECT c.id, c.text, c.document_id, d.name FROM chunks c JOIN documents d ON d.id = c.document_id
         WHERE c.workspace_id = ? AND d.status = 'indexed' AND c.id IN (${ph})`, workspaceId, ...ids,
      );
    },
    /** Keyword fallback when Vectorize is unavailable (local dev, tests). */
    async allChunks(workspaceId: string, limit = 2000) {
      return all<{ id: string; text: string; document_id: string; name: string }>(
        `SELECT c.id, c.text, c.document_id, d.name FROM chunks c JOIN documents d ON d.id = c.document_id
         WHERE c.workspace_id = ? AND d.status = 'indexed' LIMIT ?`, workspaceId, limit,
      );
    },
    async hasKnowledge(workspaceId: string) {
      return !!(await one("SELECT 1 AS x FROM documents WHERE workspace_id = ? AND status = 'indexed' LIMIT 1", workspaceId));
    },

    async addGap(workspaceId: string, conversationId: string, question: string) {
      await run('INSERT INTO knowledge_gaps (id, workspace_id, conversation_id, question, created_at) VALUES (?, ?, ?, ?, ?)', newId(), workspaceId, conversationId, question.slice(0, 500), now());
    },
    async listGaps(workspaceId: string, status = 'open') {
      return (await all('SELECT * FROM knowledge_gaps WHERE workspace_id = ? AND status = ? ORDER BY created_at DESC LIMIT 100', workspaceId, status)).map(
        (r: any): Gap => ({ id: r.id, conversationId: r.conversation_id, question: r.question, status: r.status, answerDocId: r.answer_doc_id, createdAt: r.created_at }),
      );
    },
    async getGap(workspaceId: string, id: string) {
      return one<{ id: string; question: string; status: string }>('SELECT id, question, status FROM knowledge_gaps WHERE id = ? AND workspace_id = ?', id, workspaceId);
    },
    async closeGap(workspaceId: string, id: string, status: 'answered' | 'dismissed', answerDocId: string | null) {
      await run('UPDATE knowledge_gaps SET status = ?, answer_doc_id = ? WHERE id = ? AND workspace_id = ?', status, answerDocId, id, workspaceId);
    },

    // ---------- analytics ----------
    async stats(workspaceId: string, sinceIso: string) {
      const c = await one<{ total: number; resolved: number; escalated: number }>(
        `SELECT COUNT(*) AS total, COALESCE(SUM(status = 'resolved'), 0) AS resolved, COALESCE(SUM(was_escalated), 0) AS escalated
         FROM conversations WHERE workspace_id = ? AND created_at >= ?`, workspaceId, sinceIso,
      );
      const r = await one<{ avg_ms: number | null; ai_replies: number }>(
        `SELECT AVG(response_ms) AS avg_ms, COUNT(*) AS ai_replies FROM messages
         WHERE workspace_id = ? AND sender = 'ai' AND response_ms IS NOT NULL AND created_at >= ?`, workspaceId, sinceIso,
      );
      const m = await one<{ inbound: number; outbound: number }>(
        `SELECT COALESCE(SUM(direction = 'in'), 0) AS inbound, COALESCE(SUM(direction = 'out'), 0) AS outbound
         FROM messages WHERE workspace_id = ? AND created_at >= ?`, workspaceId, sinceIso,
      );
      return {
        total: c?.total ?? 0, resolved: c?.resolved ?? 0, escalated: c?.escalated ?? 0,
        avgResponseMs: r?.avg_ms ?? null, aiReplies: r?.ai_replies ?? 0, inbound: m?.inbound ?? 0, outbound: m?.outbound ?? 0,
      };
    },
    async conversationsPerDay(workspaceId: string, sinceIso: string) {
      return all<{ day: string; total: number; escalated: number }>(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS total, COALESCE(SUM(was_escalated), 0) AS escalated
         FROM conversations WHERE workspace_id = ? AND created_at >= ? GROUP BY day ORDER BY day`, workspaceId, sinceIso,
      );
    },
    async channelCounts(workspaceId: string, sinceIso: string) {
      return all<{ type: string; n: number }>(
        `SELECT ch.type AS type, COUNT(*) AS n FROM conversations c JOIN channels ch ON ch.id = c.channel_id
         WHERE c.workspace_id = ? AND c.created_at >= ? GROUP BY ch.type`, workspaceId, sinceIso,
      );
    },
  };
}

export type Repo = ReturnType<typeof createRepo>;
