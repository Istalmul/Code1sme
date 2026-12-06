// Minimal in-memory D1 stand-in for Node tests, backed by better-sqlite3.
// Covers only what src/db/repo.ts uses: prepare().bind().first()/all()/run().
import Database from 'better-sqlite3';
import fs from 'node:fs';

export function createTestD1(): D1Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const f of fs.readdirSync(new URL('../migrations/', import.meta.url)).sort()) {
    db.exec(fs.readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  }
  const prepare = (sql: string) => {
    const stmt = db.prepare(sql);
    const bound = (args: unknown[]) => ({
      async first<T>() {
        return ((stmt.reader ? stmt.get(...args) : (stmt.run(...args), undefined)) ?? null) as T | null;
      },
      async all<T>() {
        return { results: stmt.all(...args) as T[], success: true, meta: {} };
      },
      async run() {
        const r = stmt.run(...args);
        return { success: true, results: [], meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
      },
    });
    return { bind: (...args: unknown[]) => bound(args), ...bound([]) };
  };
  return { prepare } as unknown as D1Database;
}
