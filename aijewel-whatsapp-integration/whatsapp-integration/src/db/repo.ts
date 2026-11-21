import { v4 as uuid } from "uuid";
import { db } from "./db";

export interface Contact { id: string; wa_id: string; name: string | null; created_at: string; }
export interface Conversation { id: string; contact_id: string; last_message_at: string | null; unread_count: number; created_at: string; }
export interface Message { id: string; conversation_id: string; provider_message_id: string | null; direction: "inbound" | "outbound"; body: string | null; status: string; error?: string | null; created_at: string; }
export interface Call { id: string; conversation_id: string; provider_call_id: string | null; type: string; direction: string; status: string; duration_seconds: number | null; started_at: string; ended_at: string | null; sdp_answer?: string | null; }
export interface Lead {
  id: string; name: string; phone: string; email: string | null; shop: string | null; location: string | null;
  source: string; status: string; assigned_to: string | null; tags: string | string[]; notes: string | null;
  last_contact: string | null; next_follow_up: string | null; created_at: string; updated_at: string;
}

export interface UserRow { id: string; email: string; name: string; role: "admin" | "agent"; password_hash: string; active: number; last_login_at: string | null; created_at: string; }

export const Repo = {
  // ---- Settings (key/value) — used for WhatsApp connection state ----
  getSetting(key: string): string | null {
    const r = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as any;
    return r ? r.value : null;
  },
  setSetting(key: string, value: string | null) {
    if (value === null) db.prepare("DELETE FROM settings WHERE key = ?").run(key);
    else db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  },
  findMessageByProviderId(providerMessageId: string): Message | undefined {
    return db.prepare("SELECT * FROM messages WHERE provider_message_id = ?").get(providerMessageId) as unknown as Message | undefined;
  },

  findContact(waId: string): Contact | undefined {
    return db.prepare("SELECT * FROM contacts WHERE wa_id = ?").get(waId) as unknown as Contact | undefined;
  },

  findOrCreateContact(waId: string, name?: string): Contact {
    let contact = db.prepare("SELECT * FROM contacts WHERE wa_id = ?").get(waId) as unknown as Contact | undefined;
    if (!contact) {
      const id = uuid();
      db.prepare("INSERT INTO contacts (id, wa_id, name) VALUES (?, ?, ?)").run(id, waId, name || null);
      contact = db.prepare("SELECT * FROM contacts WHERE id = ?").get(id) as unknown as Contact;
    } else if (name && !contact.name) {
      db.prepare("UPDATE contacts SET name = ? WHERE id = ?").run(name, contact.id);
      contact.name = name;
    }
    return contact;
  },

  /** Address-book sync may rename a contact. Never deletes the contact or its chats. */
  setContactName(waId: string, name: string): Contact {
    const contact = Repo.findOrCreateContact(waId, name);
    if (name && contact.name !== name) {
      db.prepare("UPDATE contacts SET name = ? WHERE id = ?").run(name, contact.id);
      contact.name = name;
    }
    return contact;
  },

  findOrCreateConversation(contactId: string): Conversation {
    let convo = db.prepare("SELECT * FROM conversations WHERE contact_id = ?").get(contactId) as unknown as Conversation | undefined;
    if (!convo) {
      const id = uuid();
      db.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run(id, contactId);
      convo = db.prepare("SELECT * FROM conversations WHERE id = ?").get(id) as unknown as Conversation;
    }
    return convo;
  },

  listConversations(): (Conversation & { contact_name: string | null; contact_wa_id: string; last_body: string | null })[] {
    return db.prepare(`
      SELECT c.*, ct.name as contact_name, ct.wa_id as contact_wa_id,
        (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_body
      FROM conversations c JOIN contacts ct ON ct.id = c.contact_id
      ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
    `).all() as unknown as any;
  },

  getConversation(id: string) {
    return db.prepare(`
      SELECT c.*, ct.name as contact_name, ct.wa_id as contact_wa_id
      FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE c.id = ?
    `).get(id);
  },

  /**
   * `createdAt` (optional, SQLite UTC "YYYY-MM-DD HH:MM:SS") lets callers keep the provider's own
   * timestamp (when WhatsApp says the message was sent) instead of the time this server received it.
   */
  addMessage(conversationId: string, direction: "inbound" | "outbound", body: string, providerMessageId?: string, status = "SENT", createdAt?: string, error?: string, countUnread = true): Message {
    const id = uuid();
    const unreadDelta = countUnread && direction === "inbound" ? 1 : 0;
    if (createdAt) {
      db.prepare(`INSERT INTO messages (id, conversation_id, provider_message_id, direction, body, status, created_at, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, conversationId, providerMessageId || null, direction, body, status, createdAt, error || null);
      // Never move "last message" backwards when an older message arrives late.
      db.prepare(`UPDATE conversations SET last_message_at = CASE WHEN last_message_at IS NULL OR last_message_at < ? THEN ? ELSE last_message_at END, unread_count = unread_count + ? WHERE id = ?`)
        .run(createdAt, createdAt, unreadDelta, conversationId);
    } else {
      db.prepare(`INSERT INTO messages (id, conversation_id, provider_message_id, direction, body, status, error) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, conversationId, providerMessageId || null, direction, body, status, error || null);
      db.prepare(`UPDATE conversations SET last_message_at = datetime('now'), unread_count = unread_count + ? WHERE id = ?`)
        .run(unreadDelta, conversationId);
    }
    return db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as unknown as Message;
  },

  /** Replaces a history media placeholder once Meta sends the real caption. Does not change status or unread. */
  updateMessageBody(providerMessageId: string, body: string): Message | undefined {
    db.prepare("UPDATE messages SET body = ? WHERE provider_message_id = ?").run(body, providerMessageId);
    return db.prepare("SELECT * FROM messages WHERE provider_message_id = ?").get(providerMessageId) as unknown as Message | undefined;
  },

  listMessages(conversationId: string): Message[] {
    return db.prepare("SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC").all(conversationId) as unknown as Message[];
  },

  /**
   * Bulk-insert messages from a WhatsApp chat export, keeping their original
   * timestamps. Re-importing the same file is safe: rows already present
   * (same provider id) are skipped. Does not touch the unread counter.
   */
  importMessages(
    conversationId: string,
    items: { direction: "inbound" | "outbound"; body: string; createdAt: string; providerId: string }[]
  ): { added: number; duplicates: number } {
    const exists = db.prepare("SELECT 1 AS x FROM messages WHERE provider_message_id = ?");
    const insert = db.prepare(
      "INSERT INTO messages (id, conversation_id, provider_message_id, direction, body, status, created_at) VALUES (?, ?, ?, ?, ?, 'SENT', ?)"
    );
    let added = 0, duplicates = 0, latest: string | null = null;
    db.exec("BEGIN");
    try {
      for (const it of items) {
        if (exists.get(it.providerId)) { duplicates++; continue; }
        insert.run(uuid(), conversationId, it.providerId, it.direction, it.body, it.createdAt);
        added++;
        if (!latest || it.createdAt > latest) latest = it.createdAt;
      }
      if (latest) {
        db.prepare("UPDATE conversations SET last_message_at = ? WHERE id = ? AND (last_message_at IS NULL OR last_message_at < ?)")
          .run(latest, conversationId, latest);
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { added, duplicates };
  },

  updateMessageStatusByProviderId(providerMessageId: string, status: string, error?: string): Message | undefined {
    db.prepare("UPDATE messages SET status = ?, error = ? WHERE provider_message_id = ?").run(status, status === "FAILED" ? error || null : null, providerMessageId);
    return db.prepare("SELECT * FROM messages WHERE provider_message_id = ?").get(providerMessageId) as unknown as Message | undefined;
  },

  /** Park a status that arrived before we knew the message (see db.ts). Old entries are dropped so the table cannot grow. */
  stashStatus(providerMessageId: string, status: string, error?: string) {
    db.prepare("DELETE FROM pending_statuses WHERE created_at < datetime('now', '-1 day')").run();
    db.prepare("INSERT INTO pending_statuses (provider_message_id, status, error) VALUES (?, ?, ?)").run(providerMessageId, status, error || null);
  },

  /** Returns (and removes) the parked statuses for a message, oldest first. */
  takeStashedStatuses(providerMessageId: string): { status: string; error: string | null }[] {
    const rows = db.prepare("SELECT status, error FROM pending_statuses WHERE provider_message_id = ? ORDER BY rowid ASC").all(providerMessageId) as unknown as { status: string; error: string | null }[];
    if (rows.length) db.prepare("DELETE FROM pending_statuses WHERE provider_message_id = ?").run(providerMessageId);
    return rows;
  },

  markConversationRead(conversationId: string) {
    db.prepare("UPDATE conversations SET unread_count = 0 WHERE id = ?").run(conversationId);
  },

  createCall(conversationId: string, type: string, direction: string, providerCallId?: string, status = "RINGING"): Call {
    const id = uuid();
    db.prepare(`INSERT INTO calls (id, conversation_id, provider_call_id, type, direction, status) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, conversationId, providerCallId || null, type, direction, status);
    return db.prepare("SELECT * FROM calls WHERE id = ?").get(id) as unknown as Call;
  },

  getCall(id: string): Call | null {
    return (db.prepare("SELECT * FROM calls WHERE id = ?").get(id) as unknown as Call) || null;
  },

  findCallByProviderId(providerCallId: string): Call | null {
    return (db.prepare("SELECT * FROM calls WHERE provider_call_id = ?").get(providerCallId) as unknown as Call) || null;
  },

  setCallAnswer(id: string, sdp: string) {
    db.prepare("UPDATE calls SET sdp_answer = ? WHERE id = ? AND (sdp_answer IS NULL OR sdp_answer = '')").run(sdp, id);
  },

  updateCallStatus(id: string, status: string, durationSeconds?: number): Call {
    if (status === "ENDED" || status === "FAILED" || status === "REJECTED") {
      db.prepare("UPDATE calls SET status = ?, duration_seconds = ?, ended_at = datetime('now') WHERE id = ?").run(status, durationSeconds ?? null, id);
    } else {
      db.prepare("UPDATE calls SET status = ? WHERE id = ?").run(status, id);
    }
    return db.prepare("SELECT * FROM calls WHERE id = ?").get(id) as unknown as Call;
  },

  listCalls(): Call[] {
    return db.prepare("SELECT * FROM calls ORDER BY started_at DESC").all() as unknown as Call[];
  },

  // ---- Leads ----

  listLeads(opts: { search?: string; status?: string } = {}): Lead[] {
    const clauses: string[] = [];
    const params: any[] = [];
    if (opts.status) { clauses.push("status = ?"); params.push(opts.status); }
    if (opts.search) {
      clauses.push("(name LIKE ? OR shop LIKE ? OR phone LIKE ? OR email LIKE ?)");
      const s = `%${opts.search}%`;
      params.push(s, s, s, s);
    }
    const where = clauses.length ? "WHERE " + clauses.join(" AND ") : "";
    return db.prepare(`SELECT * FROM leads ${where} ORDER BY created_at DESC`).all(...params) as unknown as Lead[];
  },

  getLead(id: string): Lead | undefined {
    return db.prepare("SELECT * FROM leads WHERE id = ?").get(id) as unknown as Lead | undefined;
  },

  findLeadByPhone(phone: string): Lead | undefined {
    return db.prepare("SELECT * FROM leads WHERE phone = ?").get(phone) as unknown as Lead | undefined;
  },

  createLead(data: Partial<Lead>): { lead?: Lead; duplicate?: Lead } {
    if (!data.name || !data.phone) throw new Error("name and phone are required");
    const existing = Repo.findLeadByPhone(data.phone);
    if (existing) return { duplicate: existing };
    const id = data.id || "LD-" + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 1000);
    db.prepare(`
      INSERT INTO leads (id, name, phone, email, shop, location, source, status, assigned_to, tags, notes, last_contact, next_follow_up)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, data.name, data.phone, data.email || null, data.shop || null, data.location || null,
      data.source || "WEBSITE", data.status || "NEW", data.assigned_to || null,
      JSON.stringify(data.tags || []), data.notes || null,
      data.last_contact || new Date().toISOString(), data.next_follow_up || null
    );
    return { lead: db.prepare("SELECT * FROM leads WHERE id = ?").get(id) as unknown as Lead };
  },

  updateLead(id: string, data: Partial<Lead>): Lead | undefined {
    const existing = Repo.getLead(id);
    if (!existing) return undefined;
    const merged = { ...existing, ...data };
    db.prepare(`
      UPDATE leads SET name=?, phone=?, email=?, shop=?, location=?, source=?, status=?, assigned_to=?,
        tags=?, notes=?, last_contact=?, next_follow_up=?, updated_at=datetime('now')
      WHERE id=?
    `).run(
      merged.name, merged.phone, merged.email || null, merged.shop || null, merged.location || null,
      merged.source, merged.status, merged.assigned_to || null,
      typeof merged.tags === "string" ? merged.tags : JSON.stringify(merged.tags || []),
      merged.notes || null, merged.last_contact || null, merged.next_follow_up || null, id
    );
    return db.prepare("SELECT * FROM leads WHERE id = ?").get(id) as unknown as Lead;
  },

  deleteLead(id: string): boolean {
    const res: any = db.prepare("DELETE FROM leads WHERE id = ?").run(id);
    return (res.changes || 0) > 0;
  },

  // ---- Calendar / Meetings ----

  listEvents(): any[] {
    return db.prepare("SELECT * FROM calendar_events ORDER BY event_date ASC").all();
  },

  createEvent(data: any) {
    const id = data.id || "MTG-" + Date.now().toString(36).toUpperCase();
    db.prepare(`
      INSERT INTO calendar_events (id, lead_id, customer_name, shop, event_date, event_time, type, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, data.lead_id || null, data.customer_name || null, data.shop || null, data.event_date, data.event_time || null, data.type || "Meeting", data.status || "Open", data.notes || null);
    return db.prepare("SELECT * FROM calendar_events WHERE id = ?").get(id);
  },

  updateEvent(id: string, data: any) {
    const existing: any = db.prepare("SELECT * FROM calendar_events WHERE id = ?").get(id);
    if (!existing) return undefined;
    const merged = { ...existing, ...data };
    db.prepare(`UPDATE calendar_events SET status=?, event_date=?, event_time=?, type=?, notes=? WHERE id=?`)
      .run(merged.status, merged.event_date, merged.event_time, merged.type, merged.notes, id);
    return db.prepare("SELECT * FROM calendar_events WHERE id = ?").get(id);
  },

  deleteEvent(id: string): boolean {
    const res: any = db.prepare("DELETE FROM calendar_events WHERE id = ?").run(id);
    return (res.changes || 0) > 0;
  },

  // ---- Knowledge Base ----

  listArticles(search?: string): any[] {
    if (search) {
      const s = `%${search}%`;
      return db.prepare("SELECT * FROM kb_articles WHERE title LIKE ? OR content LIKE ? OR category LIKE ? ORDER BY updated_at DESC").all(s, s, s);
    }
    return db.prepare("SELECT * FROM kb_articles ORDER BY updated_at DESC").all();
  },

  createArticle(data: any) {
    const id = data.id || "KB-" + Date.now().toString(36).toUpperCase();
    db.prepare(`INSERT INTO kb_articles (id, title, category, content, status) VALUES (?, ?, ?, ?, ?)`)
      .run(id, data.title, data.category || "General", data.content, data.status || "Published");
    return db.prepare("SELECT * FROM kb_articles WHERE id = ?").get(id);
  },

  updateArticle(id: string, data: any) {
    const existing: any = db.prepare("SELECT * FROM kb_articles WHERE id = ?").get(id);
    if (!existing) return undefined;
    const merged = { ...existing, ...data };
    db.prepare(`UPDATE kb_articles SET title=?, category=?, content=?, status=?, updated_at=datetime('now') WHERE id=?`)
      .run(merged.title, merged.category, merged.content, merged.status, id);
    return db.prepare("SELECT * FROM kb_articles WHERE id = ?").get(id);
  },

  deleteArticle(id: string): boolean {
    const res: any = db.prepare("DELETE FROM kb_articles WHERE id = ?").run(id);
    return (res.changes || 0) > 0;
  },

  // ---- Audit log ----

  logAudit(actor: string, action: string, entityType?: string, entityId?: string, ip?: string) {
    const id = uuid();
    db.prepare(`INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, ip) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, actor, action, entityType || null, entityId || null, ip || null);
  },

  listAudit(limit = 100): any[] {
    return db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?").all(limit) as unknown as any[];
  },

  // ---- Dashboard ----

  dashboardStats() {
    const totalLeads = (db.prepare("SELECT COUNT(*) c FROM leads").get() as any).c;
    const byStatus = db.prepare("SELECT status, COUNT(*) c FROM leads GROUP BY status").all() as any[];
    const statusCounts: Record<string, number> = {};
    byStatus.forEach((r) => (statusCounts[r.status] = r.c));
    const totalConversations = (db.prepare("SELECT COUNT(*) c FROM conversations").get() as any).c;
    const activeConversations = (db.prepare("SELECT COUNT(*) c FROM conversations WHERE unread_count > 0").get() as any).c;
    const totalCalls = (db.prepare("SELECT COUNT(*) c FROM calls").get() as any).c;
    const todayCalls = (db.prepare("SELECT COUNT(*) c FROM calls WHERE date(started_at) = date('now')").get() as any).c;
    const missedCalls = (db.prepare("SELECT COUNT(*) c FROM calls WHERE status IN ('FAILED','REJECTED')").get() as any).c;
    const completedCalls = (db.prepare("SELECT COUNT(*) c FROM calls WHERE status = 'ENDED'").get() as any).c;
    const meetings = (db.prepare("SELECT COUNT(*) c FROM calendar_events").get() as any).c;
    return {
      totalLeads,
      newLeads: statusCounts["NEW"] || 0,
      qualifiedLeads: statusCounts["QUALIFIED"] || 0,
      statusCounts,
      totalConversations,
      activeConversations,
      totalCalls,
      todayCalls,
      missedCalls,
      completedCalls,
      meetings,
    };
  },
  // ---- Users (login) ----
  countUsers(): number {
    return (db.prepare("SELECT COUNT(*) c FROM users").get() as any).c;
  },
  findUserByEmail(email: string): UserRow | undefined {
    return db.prepare("SELECT * FROM users WHERE email = ?").get(String(email).trim().toLowerCase()) as unknown as UserRow | undefined;
  },
  findUserById(id: string): UserRow | undefined {
    return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as UserRow | undefined;
  },
  listUsers(): Omit<UserRow, "password_hash">[] {
    return db.prepare("SELECT id, email, name, role, active, last_login_at, created_at FROM users ORDER BY created_at ASC").all() as unknown as any;
  },
  createUser(email: string, name: string, role: "admin" | "agent", passwordHash: string): UserRow {
    const id = uuid();
    db.prepare("INSERT INTO users (id, email, name, role, password_hash) VALUES (?, ?, ?, ?, ?)").run(id, String(email).trim().toLowerCase(), name, role, passwordHash);
    return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as UserRow;
  },
  setUserPassword(id: string, passwordHash: string) {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, id);
  },
  setUserActive(id: string, active: boolean) {
    db.prepare("UPDATE users SET active = ? WHERE id = ?").run(active ? 1 : 0, id);
  },
  touchLogin(id: string) {
    db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(id);
  },

  // ---- Call webhook events (stored exactly as Meta sent them) ----
  addCallEvent(providerCallId: string | null, event: string | null, payload: unknown) {
    const text = JSON.stringify(payload ?? {});
    db.prepare("INSERT INTO call_events (id, provider_call_id, event, payload) VALUES (?, ?, ?, ?)").run(uuid(), providerCallId, event, text.slice(0, 20000));
  },
  listCallEvents(limit = 100) {
    return db.prepare("SELECT * FROM call_events ORDER BY received_at DESC, rowid DESC LIMIT ?").all(limit) as unknown as any[];
  },
  setCallProviderId(id: string, providerCallId: string) {
    db.prepare("UPDATE calls SET provider_call_id = ? WHERE id = ?").run(providerCallId, id);
  },
};
