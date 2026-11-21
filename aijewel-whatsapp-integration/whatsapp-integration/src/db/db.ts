import { DatabaseSync } from "node:sqlite";
import fs from "fs";
import path from "path";
import { config } from "../config";
import { runMigrations } from "./migrations";

const dir = path.dirname(config.databaseFile);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

// Uses Node's built-in SQLite (stable since Node 22.5, no native compilation
// required — this avoids the node-gyp/Visual-Studio build step that
// better-sqlite3 needs on Windows). Requires Node.js 22.5+.
export const db = new DatabaseSync(config.databaseFile);
db.exec("PRAGMA journal_mode = WAL;");

db.exec(`
CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  wa_id TEXT UNIQUE NOT NULL,        -- phone number in WhatsApp's format, e.g. 919841012345
  name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES contacts(id),
  last_message_at TEXT,
  unread_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  provider_message_id TEXT,          -- WhatsApp's wamid, used to correlate status webhooks
  direction TEXT NOT NULL,           -- 'inbound' | 'outbound'
  body TEXT,
  status TEXT NOT NULL DEFAULT 'SENT', -- SENT | DELIVERED | READ | FAILED
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_messages_provider_id ON messages(provider_message_id);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);

CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  provider_call_id TEXT,
  type TEXT NOT NULL,                -- 'voice' | 'video_fallback'
  direction TEXT NOT NULL,           -- 'business_initiated' | 'user_initiated'
  status TEXT NOT NULL DEFAULT 'RINGING', -- RINGING | CONNECTED | ENDED | FAILED | REJECTED
  duration_seconds INTEGER,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  shop TEXT,
  location TEXT,
  source TEXT NOT NULL DEFAULT 'WEBSITE',
  status TEXT NOT NULL DEFAULT 'NEW',
  assigned_to TEXT,
  tags TEXT,                         -- JSON array, stored as text
  notes TEXT,
  last_contact TEXT,
  next_follow_up TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);

CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  lead_id TEXT,
  customer_name TEXT,
  shop TEXT,
  event_date TEXT NOT NULL,          -- ISO date/time
  event_time TEXT,
  type TEXT NOT NULL DEFAULT 'Meeting',
  status TEXT NOT NULL DEFAULT 'Open',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_date ON calendar_events(event_date);

CREATE TABLE IF NOT EXISTS kb_articles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Published',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`);

// ── WhatsApp hardening (safe to run on an existing database) ───────────────
// Why the failure reason was lost before: only the status was stored. Add a column for it.
const msgCols = (db.prepare("PRAGMA table_info(messages)").all() as any[]).map((c) => c.name);
if (!msgCols.includes("error")) db.exec("ALTER TABLE messages ADD COLUMN error TEXT");

// A provider message id (wamid) must exist only once, so a retried webhook can never create a second copy.
// If an old database already holds duplicates the index cannot be built; the app-level check still protects us.
try {
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_messages_provider_id ON messages(provider_message_id) WHERE provider_message_id IS NOT NULL");
} catch (e: any) {
  console.warn("[db] could not add unique index on messages.provider_message_id (existing duplicates?):", e?.message);
}

// A delivery/read status can reach us a moment before the send request has finished saving the message
// (Meta answers the send call, then fires the webhook). Park such statuses here and apply them once the message exists.
db.exec(`
CREATE TABLE IF NOT EXISTS pending_statuses (
  provider_message_id TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pending_statuses_id ON pending_statuses(provider_message_id);
`);

// ── Versioned migrations (additive only; a backup snapshot is taken first if the database already holds data) ──
const migration = runMigrations(db, config.databaseFile);
if (migration.backupFile) console.log("[db] backup written before migrating:", migration.backupFile);
if (migration.applied.length) console.log("[db] applied migrations:", migration.applied.join(", "));
