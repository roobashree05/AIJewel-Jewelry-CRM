import fs from "fs";
import path from "path";
import QRCode from "qrcode";
import pino from "pino";
import { v4 as uuid } from "uuid";
import { WhatsAppProvider, SendTextResult, CallPermissionResult, CallInitiateResult } from "./WhatsAppProvider";
import { Repo } from "../db/repo";
import { emit } from "../realtime/socket";
import { config } from "../config";

/**
 * "Scan QR" mode — links this server as a *linked device* on a normal
 * WhatsApp / WhatsApp Business app (exactly like WhatsApp Web), using the
 * open-source Baileys library.
 *
 * IMPORTANT LIMITS (these are WhatsApp's, not this code's):
 *  - Unofficial. WhatsApp can ban numbers that automate/bulk-message.
 *  - Text messaging works. Placing voice/video calls does NOT — no linked-
 *    device library can place calls. Incoming calls are only *logged*.
 */

const SESSION_DIR = path.join(path.dirname(config.databaseFile), "wa-session");

function loadBaileys(): any {
  try {
    // Lazy so mock/cloud modes keep working even if this package isn't installed.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require("@whiskeysockets/baileys");
  } catch {
    throw new Error("QR mode needs the 'baileys' package. Run: npm install   (then restart the backend)");
  }
}

export type QrStatus = "disconnected" | "connecting" | "qr" | "connected";
export interface QrSnapshot { status: QrStatus; qr: string | null; phone: string | null; error: string | null; }

export class BaileysWhatsAppProvider implements WhatsAppProvider {
  private sock: any = null;
  private starting = false;
  private wantConnected = false;
  private status: QrStatus = "disconnected";
  private qr: string | null = null;
  private phone: string | null = null;
  private lastError: string | null = null;
  private callMap = new Map<string, { id: string; startedAt: number }>();

  snapshot(): QrSnapshot {
    return { status: this.status, qr: this.qr, phone: this.phone, error: this.lastError };
  }
  hasSavedSession(): boolean {
    return fs.existsSync(path.join(SESSION_DIR, "creds.json"));
  }
  private push() {
    emit("wa:status", { mode: "qr", ...this.snapshot() });
  }

  async start(): Promise<void> {
    if (this.sock || this.starting) return;
    this.starting = true;
    this.wantConnected = true;
    this.lastError = null;
    try {
      const b = loadBaileys();
      const makeSocket = b.default || b.makeWASocket;
      const { state, saveCreds } = await b.useMultiFileAuthState(SESSION_DIR);
      let version: number[] | undefined;
      try { version = (await b.fetchLatestBaileysVersion()).version; } catch { /* use library default */ }

      const sock = makeSocket({
        auth: state,
        version,
        logger: pino({ level: "silent" }),
        browser: b.Browsers.macOS("Desktop"),
        printQRInTerminal: false,
        syncFullHistory: false,
        markOnlineOnConnect: false,
      });
      this.sock = sock;
      this.status = "connecting";
      this.push();

      sock.ev.on("creds.update", saveCreds);

      sock.ev.on("connection.update", async (u: any) => {
        if (this.sock !== sock) return; // stale socket
        if (u.qr) {
          this.qr = await QRCode.toDataURL(u.qr, { margin: 1, width: 280 });
          this.status = "qr";
          this.push();
        }
        if (u.connection === "open") {
          this.status = "connected";
          this.qr = null;
          this.lastError = null;
          this.phone = String(sock.user?.id || "").split(":")[0].split("@")[0] || null;
          console.log(`[wa-qr] connected as ${this.phone}`);
          this.push();
        }
        if (u.connection === "close") {
          const code = (u.lastDisconnect?.error as any)?.output?.statusCode;
          this.sock = null;
          this.qr = null;
          this.status = "disconnected";
          if (code === b.DisconnectReason.loggedOut) {
            this.wantConnected = false;
            this.phone = null;
            this.wipeSession();
            this.lastError = "Logged out from the phone. Generate a new QR to link again.";
          } else if (code === b.DisconnectReason.timedOut && !state.creds.registered) {
            this.wantConnected = false;
            this.lastError = "QR expired before it was scanned. Click 'Generate QR' again.";
          }
          this.push();
          // After a successful scan WhatsApp forces one restart (code 515) — reconnect.
          if (this.wantConnected) setTimeout(() => this.start().catch(() => {}), 1500);
        }
      });

      sock.ev.on("messages.upsert", (up: any) => this.onMessages(up));
      sock.ev.on("messages.update", (ups: any[]) => this.onStatusUpdates(ups));
      sock.ev.on("call", (calls: any[]) => calls.forEach((c) => this.onCall(c)));
    } catch (e: any) {
      this.lastError = e?.message || String(e);
      this.status = "disconnected";
      this.sock = null;
      this.push();
    } finally {
      this.starting = false;
    }
  }

  async logout(): Promise<void> {
    this.wantConnected = false;
    const sock = this.sock;
    this.sock = null;
    try { await sock?.logout(); } catch { /* already closed */ }
    this.wipeSession();
    this.status = "disconnected";
    this.qr = null;
    this.phone = null;
    this.push();
  }

  private wipeSession() {
    try { fs.rmSync(SESSION_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  // ── Incoming ──────────────────────────────────────────────────────────

  /**
   * Phone number (digits) of the chat a message belongs to.
   * WhatsApp now addresses many customers by an anonymous "@lid" id instead of their number; the number
   * is supplied alongside it (senderPn / remoteJidAlt / participantPn). Group, status and channel chats → null.
   */
  private phoneOf(key: any): string | null {
    const candidates: string[] = [key?.remoteJid, key?.senderPn, key?.remoteJidAlt, key?.participantPn, key?.participantAlt].filter(Boolean);
    const pn = candidates.find((j) => String(j).endsWith("@s.whatsapp.net"));
    if (pn) return String(pn).split("@")[0].split(":")[0];
    return null;
  }

  /** Message text, looking through WhatsApp's wrappers (disappearing / view-once / document-with-caption). Null = not a chat message. */
  private textOf(message: any): string | null {
    let msg = message;
    for (let i = 0; i < 4 && msg; i++) {
      const inner = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message || msg.documentWithCaptionMessage?.message || msg.editedMessage?.message;
      if (!inner) break;
      msg = inner;
    }
    if (!msg) return null;
    const kind = Object.keys(msg).find((k) => k !== "messageContextInfo");
    // Protocol / key-distribution / reaction events are bookkeeping, not chat bubbles.
    if (!kind || ["protocolMessage", "senderKeyDistributionMessage", "reactionMessage", "pollUpdateMessage", "keepInChatMessage"].includes(kind)) return null;
    return (
      msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || msg.videoMessage?.caption || msg.documentMessage?.caption ||
      `[${kind.replace("Message", "")} message]`
    );
  }

  private onMessages(up: any) {
    // "notify" = live messages. ("append" = history/echo of what this server itself sent — already saved.)
    if (up.type !== "notify") return;
    for (const m of up.messages || []) {
      try {
        if (!m.message) continue;
        const rawJid: string = m.key?.remoteJid || "";
        if (rawJid === "status@broadcast" || rawJid.endsWith("@g.us") || rawJid.endsWith("@newsletter") || rawJid.endsWith("@broadcast")) continue;
        const waId = this.phoneOf(m.key);
        if (!waId) {
          console.warn(`[wa-qr] could not work out the phone number for chat ${rawJid} — message not stored (WhatsApp sent an anonymous id without a number)`);
          continue;
        }
        const pid: string | undefined = m.key.id;
        if (pid && Repo.findMessageByProviderId(pid)) continue; // already stored (e.g. sent from this CRM)
        const text = this.textOf(m.message);
        if (text === null) continue;
        const fromMe = !!m.key.fromMe; // typed on the phone itself
        const secs = Number(typeof m.messageTimestamp === "object" && m.messageTimestamp?.toNumber ? m.messageTimestamp.toNumber() : m.messageTimestamp);
        const ms = secs * 1000;
        const sentAt = Number.isFinite(ms) && ms > 0 && ms < Date.now() + 5 * 60 * 1000 ? new Date(ms).toISOString().slice(0, 19).replace("T", " ") : undefined;

        const contact = Repo.findOrCreateContact(waId, fromMe ? undefined : m.pushName);
        const convo = Repo.findOrCreateConversation(contact.id);
        const saved = Repo.addMessage(convo.id, fromMe ? "outbound" : "inbound", text, pid, fromMe ? "SENT" : "RECEIVED", sentAt);
        const fresh = Repo.getConversation(convo.id) as any;
        emit("message:new", { conversationId: convo.id, message: saved, contact, unread: fresh?.unread_count ?? 0 });
        console.log(`[wa-qr] ${fromMe ? "outgoing (from phone)" : "incoming"} message ${fromMe ? "to" : "from"} ${waId} → conversation ${convo.id}`);
      } catch (e) {
        console.error("[wa-qr] inbound error:", e);
      }
    }
  }

  private onStatusUpdates(updates: any[]) {
    const RANK: Record<string, number> = { SENT: 1, DELIVERED: 2, READ: 3 };
    for (const u of updates || []) {
      const st = u?.update?.status;
      const pid = u?.key?.id;
      if (!pid || typeof st !== "number" || !u?.key?.fromMe) continue; // only receipts for OUR messages
      // Baileys: 2 = server accepted, 3 = delivered to the phone, 4/5 = read / played.
      const mapped = st >= 4 ? "READ" : st === 3 ? "DELIVERED" : st === 2 ? "SENT" : null;
      if (!mapped) continue;
      const current = Repo.findMessageByProviderId(pid);
      if (!current || (RANK[mapped] || 0) <= (RANK[current.status] || 0)) continue; // never go backwards
      const upd = Repo.updateMessageStatusByProviderId(pid, mapped);
      if (upd) emit("message:status", { conversationId: upd.conversation_id, messageId: upd.id, providerMessageId: pid, status: mapped });
    }
  }

  /** Incoming WhatsApp calls are only LOGGED (offer/accept/reject/timeout/terminate). They keep ringing on the phone. */
  private onCall(c: any) {
    try {
      const from = String(c.from || "");
      if (c.isGroup || !from.endsWith("@s.whatsapp.net")) return;
      if (c.status === "offer") {
        const contact = Repo.findOrCreateContact(from.split("@")[0]);
        const convo = Repo.findOrCreateConversation(contact.id);
        const call = Repo.createCall(convo.id, c.isVideo ? "video" : "voice", "user_initiated", c.id);
        this.callMap.set(c.id, { id: call.id, startedAt: Date.now() });
        emit("call:new", call);
        return;
      }
      const tracked = this.callMap.get(c.id);
      if (!tracked) return;
      const map: Record<string, string> = { accept: "CONNECTED", reject: "REJECTED", timeout: "FAILED", terminate: "ENDED" };
      const next = map[c.status];
      if (!next) return;
      const secs = next === "ENDED" ? Math.round((Date.now() - tracked.startedAt) / 1000) : undefined;
      emit("call:status", Repo.updateCallStatus(tracked.id, next, secs));
      if (["ENDED", "FAILED", "REJECTED"].includes(next)) this.callMap.delete(c.id);
    } catch (e) {
      console.error("[wa-qr] call event error:", e);
    }
  }

  /** true/false = number is / isn't on WhatsApp; null = couldn't check (not connected). */
  async checkNumber(waId: string): Promise<boolean | null> {
    if (!this.sock || this.status !== "connected") return null;
    try {
      const r = await this.sock.onWhatsApp(waId);
      return !!(r && r[0] && r[0].exists);
    } catch {
      return null;
    }
  }

  // ── WhatsAppProvider interface ────────────────────────────────────────
  async sendMessage(to: string, text: string): Promise<SendTextResult> {
    if (!this.sock || this.status !== "connected") {
      return { providerMessageId: "", status: "FAILED", error: "WhatsApp (QR) is not connected. Open 'Connect WhatsApp' and scan the QR first." };
    }
    try {
      const res = await this.sock.sendMessage(`${to}@s.whatsapp.net`, { text });
      return { providerMessageId: res?.key?.id || "qr-" + uuid(), status: "SENT" };
    } catch (e: any) {
      return { providerMessageId: "", status: "FAILED", error: e?.message || "Send failed" };
    }
  }

  async sendTemplate(to: string, _t: string, _l: string, params: string[]): Promise<SendTextResult> {
    // Templates are a Cloud API concept; in QR mode send plain text instead.
    return this.sendMessage(to, params.join(" "));
  }

  async markAsRead(_id: string): Promise<void> { return; }

  async requestCallPermission(_to: string): Promise<CallPermissionResult> {
    return { requested: false, error: "Calls can't be placed in QR mode. Use the official Cloud API (number + OTP) for voice calling." };
  }
  async initiateVoiceCall(_to: string): Promise<CallInitiateResult> {
    return { callId: "", status: "FAILED", error: "Calls can't be placed in QR mode." };
  }
  async sendVideoCallFallback(to: string): Promise<SendTextResult> {
    if (!config.calling.videoFallbackUrl) {
      return { providerMessageId: "", status: "FAILED", error: "VIDEO_CALL_FALLBACK_URL is not set in .env" };
    }
    return this.sendMessage(to, `Let's continue over video — join here: ${config.calling.videoFallbackUrl}`);
  }
}

export const qrSession = new BaileysWhatsAppProvider();
