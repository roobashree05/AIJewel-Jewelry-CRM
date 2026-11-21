import fs from "fs";
import path from "path";
import type { DatabaseSync } from "node:sqlite";

/**
 * Versioned, ADDITIVE migrations. Rules that keep your data safe:
 *  - only CREATE ... IF NOT EXISTS / ADD COLUMN; never DROP, DELETE or rewrite existing data
 *  - each migration runs once and is recorded in schema_migrations
 *  - before applying anything to a database that already holds data, a consistent snapshot is
 *    written to <database folder>/backups/ (SQLite "VACUUM INTO")
 * The original tables are still created by db.ts exactly as before.
 */
export interface Migration { version: number; name: string; sql: string }

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "users",
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'agent',      -- 'admin' | 'agent'
        password_hash TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        last_login_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );`,
  },
  {
    version: 2,
    name: "call_events",
    sql: `
      CREATE TABLE IF NOT EXISTS call_events (
        id TEXT PRIMARY KEY,
        provider_call_id TEXT,
        event TEXT,                               -- Meta's event name, stored as received
        payload TEXT NOT NULL,                    -- raw JSON from Meta (no secrets are ever in it)
        received_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_call_events_call ON call_events(provider_call_id);`,
  },
  {
    version: 3,
    name: "call_sdp_answer",
    sql: `ALTER TABLE calls ADD COLUMN sdp_answer TEXT;`,
  },
];

function tableExists(db: DatabaseSync, name: string): boolean {
  return !!db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name=?").get(name);
}

function holdsData(db: DatabaseSync): boolean {
  for (const t of ["contacts", "messages", "leads", "conversations"]) {
    if (tableExists(db, t) && db.prepare(`SELECT 1 AS x FROM ${t} LIMIT 1`).get()) return true;
  }
  return false;
}

export interface MigrationResult { applied: number[]; backupFile: string | null; current: number }

export function runMigrations(db: DatabaseSync, databaseFile: string, migrations: Migration[] = MIGRATIONS): MigrationResult {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now')))");
  const done = new Set((db.prepare("SELECT version FROM schema_migrations").all() as any[]).map((r) => Number(r.version)));
  const pending = migrations.filter((m) => !done.has(m.version)).sort((a, b) => a.version - b.version);

  let backupFile: string | null = null;
  if (pending.length && holdsData(db) && databaseFile && databaseFile !== ":memory:") {
    const dir = path.join(path.dirname(databaseFile), "backups");
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const file = path.join(dir, `${path.basename(databaseFile, path.extname(databaseFile))}-before-v${pending[0].version}-${stamp}.db`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    backupFile = file;
  }

  const applied: number[] = [];
  for (const m of pending) {
    db.exec("BEGIN");
    try {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, name) VALUES (?, ?)").run(m.version, m.name);
      db.exec("COMMIT");
      applied.push(m.version);
    } catch (e) {
      db.exec("ROLLBACK");
      throw new Error(`Migration ${m.version} (${m.name}) failed and was rolled back: ${(e as Error).message}`);
    }
  }
  const current = Math.max(0, ...Array.from(done), ...applied);
  return { applied, backupFile, current };
}
