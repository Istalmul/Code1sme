// All SQL lives here (D1 = SQLite). Queries use ON CONFLICT clauses that SQLite and
// Postgres both understand, so another backend only needs a new implementation of this file.

export interface Settings {
  accessToken: string | null;
  phoneNumberId: string | null;
  businessAccountId: string | null;
  verifyToken: string | null;
  updatedAt: string | null;
}

export interface Bot {
  id: number;
  name: string;
  flowJson: string;
  isActive: boolean;
  phoneNumberId: string | null;
  accessToken: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  botId: number;
  waUserId: string;
  currentNodeId: string;
  updatedAt: string;
}

export interface MessageRow {
  id: number;
  botId: number | null;
  waUserId: string;
  direction: 'in' | 'out';
  waMessageId: string | null;
  kind: string;
  body: string;
  createdAt: string;
}

const now = () => new Date().toISOString();

const botFromRow = (r: any): Bot => ({
  id: r.id,
  name: r.name,
  flowJson: r.flow_json,
  isActive: r.is_active === 1,
  phoneNumberId: r.phone_number_id,
  accessToken: r.access_token,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function createRepo(db: D1Database) {
  const one = <T>(sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args).first<T>();
  const all = async <T>(sql: string, ...args: unknown[]) => (await db.prepare(sql).bind(...args).all<T>()).results;
  const run = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args).run();
  const sessionFromRow = (r: any): Session => ({ botId: r.bot_id, waUserId: r.wa_user_id, currentNodeId: r.current_node_id, updatedAt: r.updated_at });

  return {
    async getSettings(): Promise<Settings> {
      const r = await one<any>('SELECT * FROM settings WHERE id = 1');
      return {
        accessToken: r?.access_token ?? null,
        phoneNumberId: r?.phone_number_id ?? null,
        businessAccountId: r?.business_account_id ?? null,
        verifyToken: r?.verify_token ?? null,
        updatedAt: r?.updated_at ?? null,
      };
    },

    async saveSettings(s: Omit<Settings, 'updatedAt'>): Promise<void> {
      await run(
        `INSERT INTO settings (id, access_token, phone_number_id, business_account_id, verify_token, updated_at)
         VALUES (1, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           access_token = excluded.access_token,
           phone_number_id = excluded.phone_number_id,
           business_account_id = excluded.business_account_id,
           verify_token = excluded.verify_token,
           updated_at = excluded.updated_at`,
        s.accessToken, s.phoneNumberId, s.businessAccountId, s.verifyToken, now(),
      );
    },

    async listBots(): Promise<Bot[]> {
      return (await all<any>('SELECT * FROM bots ORDER BY id')).map(botFromRow);
    },

    async listActiveBots(): Promise<Bot[]> {
      return (await all<any>('SELECT * FROM bots WHERE is_active = 1 ORDER BY id')).map(botFromRow);
    },

    async getBot(id: number): Promise<Bot | null> {
      const r = await one<any>('SELECT * FROM bots WHERE id = ?', id);
      return r ? botFromRow(r) : null;
    },

    async createBot(b: { name: string; flowJson: string; isActive: boolean; phoneNumberId: string | null; accessToken: string | null }): Promise<number> {
      const ts = now();
      const r = await one<{ id: number }>(
        `INSERT INTO bots (name, flow_json, is_active, phone_number_id, access_token, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        b.name, b.flowJson, b.isActive ? 1 : 0, b.phoneNumberId, b.accessToken, ts, ts,
      );
      return r!.id;
    },

    async updateBot(id: number, b: { name: string; flowJson: string; phoneNumberId: string | null; accessToken: string | null }): Promise<void> {
      await run(
        'UPDATE bots SET name = ?, flow_json = ?, phone_number_id = ?, access_token = ?, updated_at = ? WHERE id = ?',
        b.name, b.flowJson, b.phoneNumberId, b.accessToken, now(), id,
      );
    },

    async setBotActive(id: number, active: boolean): Promise<void> {
      await run('UPDATE bots SET is_active = ?, updated_at = ? WHERE id = ?', active ? 1 : 0, now(), id);
    },

    async getSession(botId: number, waUserId: string): Promise<Session | null> {
      const r = await one<any>('SELECT * FROM sessions WHERE bot_id = ? AND wa_user_id = ?', botId, waUserId);
      return r ? sessionFromRow(r) : null;
    },

    /** Most recently active session for this user among the given bots. */
    async latestSessionAmong(botIds: number[], waUserId: string): Promise<Session | null> {
      if (botIds.length === 0) return null;
      const placeholders = botIds.map(() => '?').join(',');
      const r = await one<any>(
        `SELECT * FROM sessions WHERE wa_user_id = ? AND bot_id IN (${placeholders}) ORDER BY updated_at DESC LIMIT 1`,
        waUserId, ...botIds,
      );
      return r ? sessionFromRow(r) : null;
    },

    async saveSession(botId: number, waUserId: string, currentNodeId: string): Promise<void> {
      await run(
        `INSERT INTO sessions (bot_id, wa_user_id, current_node_id, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (bot_id, wa_user_id) DO UPDATE SET current_node_id = excluded.current_node_id, updated_at = excluded.updated_at`,
        botId, waUserId, currentNodeId, now(),
      );
    },

    async clearSession(botId: number, waUserId: string): Promise<void> {
      await run('DELETE FROM sessions WHERE bot_id = ? AND wa_user_id = ?', botId, waUserId);
    },

    /** Returns true the first time an id is seen, false for duplicates. Atomic in D1. */
    async markProcessed(waMessageId: string): Promise<boolean> {
      const res = await run(
        'INSERT INTO processed_messages (wa_message_id, received_at) VALUES (?, ?) ON CONFLICT (wa_message_id) DO NOTHING',
        waMessageId, now(),
      );
      return res.meta.changes === 1;
    },

    async pruneProcessed(olderThanDays = 7): Promise<void> {
      const cutoff = new Date(Date.now() - olderThanDays * 86_400_000).toISOString();
      await run('DELETE FROM processed_messages WHERE received_at < ?', cutoff);
    },

    async logMessage(m: Omit<MessageRow, 'id' | 'createdAt'>): Promise<void> {
      await run(
        `INSERT INTO messages (bot_id, wa_user_id, direction, wa_message_id, kind, body, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        m.botId, m.waUserId, m.direction, m.waMessageId, m.kind, m.body, now(),
      );
    },

    async recentMessages(botId: number, limit = 50): Promise<MessageRow[]> {
      return (await all<any>('SELECT * FROM messages WHERE bot_id = ? ORDER BY id DESC LIMIT ?', botId, limit)).map((r) => ({
        id: r.id,
        botId: r.bot_id,
        waUserId: r.wa_user_id,
        direction: r.direction,
        waMessageId: r.wa_message_id,
        kind: r.kind,
        body: r.body,
        createdAt: r.created_at,
      }));
    },
  };
}

export type Repo = ReturnType<typeof createRepo>;
