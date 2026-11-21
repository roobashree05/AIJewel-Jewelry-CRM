import { Router, Request, Response } from "express";
import crypto from "crypto";
import { config } from "../config";
import { Repo } from "../db/repo";
import { emit } from "../realtime/socket";
import { applyStatus } from "../services/messageStatus";
import { friendlyMetaError } from "../utils/metaErrors";
import { callPermissionReplyText, mapCallEvent } from "../utils/calling";
import { scheduleAutoReply } from "../services/autoReply";

export const whatsappWebhookRouter = Router();

/** SQLite-style UTC timestamp ("YYYY-MM-DD HH:MM:SS") from Meta's unix-seconds string, or undefined if it looks wrong. */
function sqlUtcFromUnix(ts: unknown): string | undefined {
  const secs = Number(ts);
  if (!Number.isFinite(secs) || secs <= 0) return undefined;
  const ms = secs * 1000;
  if (ms > Date.now() + 5 * 60 * 1000) return undefined; // clock skew / bad data — fall back to "now"
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/** Readable text for any inbound message type. Unknown types become a clear placeholder, never an empty bubble. */
function bodyOf(msg: any): string {
  const placeholder = `[${msg.type || "unknown"} message]`;
  switch (msg.type) {
    case "text":
      return msg.text?.body || placeholder;
    case "button":
      return msg.button?.text || msg.button?.payload || placeholder;
    case "interactive":
      return callPermissionReplyText(msg.interactive) || msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || placeholder;
    case "image":
    case "video":
    case "document":
      return msg[msg.type]?.caption || placeholder;
    case "media_placeholder":
      return "[media message]";
    default:
      return placeholder;
  }
}

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

function isMediaPlaceholder(body: string | null): boolean {
  return !body || body === "[media message]" || /media_placeholder/i.test(body);
}

/** Customer wa_id for an echo or a history media follow-up. The business display number is never used as the customer. */
function customerWaId(msg: any, metadata: any): string {
  const from = digits(msg?.from);
  const to = digits(msg?.to);
  const business = digits(metadata?.display_phone_number);
  if (to && business && from === business) return to;
  if (from && business && to === business) return from;
  if (to && !from) return to;
  return from;
}

function historyStatus(direction: "inbound" | "outbound", raw: unknown): string {
  const s = String(raw || "").toUpperCase();
  if (s === "ERROR") return "FAILED";
  if (s === "READ" || s === "PLAYED") return "READ";
  if (s === "DELIVERED") return "DELIVERED";
  if (direction === "inbound") return "RECEIVED";
  return "SENT";
}

/**
 * Stores one WhatsApp message on the customer's conversation.
 * History imports do not mark the chat unread and do not push a live event (the CRM polls).
 * A later history webhook can fill in a media placeholder without creating a second row.
 */
function storeChatMessage(opts: {
  waId: string;
  name?: string;
  direction: "inbound" | "outbound";
  msg: any;
  status: string;
  countUnread: boolean;
  notify: boolean;
}): { result: "saved" | "duplicate" | "updated" | "skipped"; conversationId?: string } {
  const waId = digits(opts.waId);
  const msg = opts.msg;
  if (!waId || !msg?.id) return { result: "skipped" };
  if (msg.type === "reaction" || msg.type === "system" || msg.type === "unsupported") return { result: "skipped" };
  const body = bodyOf(msg);
  const existing = Repo.findMessageByProviderId(String(msg.id));
  if (existing) {
    if (isMediaPlaceholder(existing.body) && !isMediaPlaceholder(body)) {
      Repo.updateMessageBody(String(msg.id), body);
      return { result: "updated", conversationId: existing.conversation_id };
    }
    return { result: "duplicate", conversationId: existing.conversation_id };
  }
  const contact = Repo.findOrCreateContact(waId, opts.name);
  const convo = Repo.findOrCreateConversation(contact.id);
  const saved = Repo.addMessage(convo.id, opts.direction, body, String(msg.id), opts.status, sqlUtcFromUnix(msg.timestamp), undefined, opts.countUnread);
  if (opts.notify) {
    const fresh = Repo.getConversation(convo.id) as any;
    emit("message:new", { conversationId: convo.id, message: saved, contact, unread: fresh?.unread_count ?? 0 });
  }
  return { result: "saved", conversationId: convo.id };
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * Meta calls this once when you save the webhook URL in the App Dashboard.
 * https://developers.facebook.com/docs/graph-api/webhooks/getting-started
 */
whatsappWebhookRouter.get("/", (req: Request, res: Response) => {
  const mode = req.query["hub.mode"];
  const token = String(req.query["hub.verify_token"] ?? "");
  const challenge = req.query["hub.challenge"];
  const expected = config.meta.webhookVerifyToken;

  if (!expected) {
    console.error("[webhook] verification refused: META_WEBHOOK_VERIFY_TOKEN is not set in .env");
    return res.sendStatus(403);
  }
  if (mode === "subscribe" && safeEqual(token, expected) && challenge !== undefined) {
    console.log("[webhook] verified by Meta");
    Repo.setSetting("webhook_verified_at", new Date().toISOString());
    return res.status(200).send(String(challenge));
  }
  console.warn("[webhook] verification failed (wrong verify token or mode)");
  res.sendStatus(403);
});

/**
 * Verifies the X-Hub-Signature-256 header so we know the payload really came from Meta.
 * If META_APP_SECRET is not set we REFUSE the request (anyone could otherwise post fake
 * customer messages) unless ALLOW_UNSIGNED_WEBHOOKS=true is set explicitly for local testing.
 */
function verifySignature(req: Request): boolean {
  if (!config.meta.appSecret) {
    if (process.env.ALLOW_UNSIGNED_WEBHOOKS === "true") return true;
    console.error("[webhook] rejected: META_APP_SECRET is not set, so the payload cannot be verified as coming from Meta");
    return false;
  }
  const signature = req.header("x-hub-signature-256");
  if (!signature) return false;
  const expected =
    "sha256=" + crypto.createHmac("sha256", config.meta.appSecret).update((req as any).rawBody || "").digest("hex");
  return safeEqual(signature, expected);
}

whatsappWebhookRouter.post("/", (req: Request, res: Response) => {
  if (!verifySignature(req)) {
    console.warn("[webhook] signature verification failed");
    return res.sendStatus(401);
  }

  // A valid, signed POST from Meta reached us — remember it so the CRM can honestly show "webhook active".
  Repo.setSetting("webhook_last_event_at", new Date().toISOString());

  // Not a WhatsApp event (e.g. another product's test ping) — acknowledge and ignore.
  if (req.body?.object !== "whatsapp_business_account") return res.sendStatus(200);

  let hadError = false;

  for (const entry of req.body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change?.value;
      if (!value) continue;

      // Only accept events for OUR number, if we know it.
      const incomingNumberId = value.metadata?.phone_number_id;
      if (config.meta.phoneNumberId && incomingNumberId && String(incomingNumberId) !== String(config.meta.phoneNumberId)) {
        console.warn(`[webhook] ignored event for phone_number_id ${incomingNumberId} (this CRM is configured for ${config.meta.phoneNumberId})`);
        continue;
      }

      const field = String(change.field || "messages");

      // Messages the business sends from the WhatsApp Business app (coexistence). Stored as outbound.
      // This does not call Meta and cannot disconnect the number.
      if (field === "smb_message_echoes") {
        for (const msg of value.message_echoes || []) {
          try {
            const waId = customerWaId(msg, value.metadata);
            const result = storeChatMessage({ waId, direction: "outbound", msg, status: "SENT", countUnread: false, notify: true });
            if (result.result === "saved") {
              Repo.setSetting("coexistence_echo_seen", "true");
              console.log(`[webhook] business-app echo saved for ${waId}`);
            } else if (result.result === "duplicate") console.log(`[webhook] duplicate ${msg?.id} ignored`);
          } catch (err: any) {
            if (/UNIQUE constraint/i.test(String(err?.message))) { console.log(`[webhook] duplicate ${msg?.id} ignored (already saved)`); continue; }
            hadError = true;
            console.error("[webhook] could not save business-app echo:", err?.message || err);
          }
        }
        continue;
      }

      // Chat history shared after Embedded Signup coexistence onboarding. Read-only persistence.
      if (field === "history") {
        try {
          for (const block of value.history || []) {
            for (const e of block.errors || []) {
              console.warn(`[webhook] history sync: ${e.message || e.title || e.code}`);
              if (Number(e.code) === 2593109) Repo.setSetting("history_sync", "declined");
            }
            if (block.metadata?.progress !== undefined) Repo.setSetting("history_sync_progress", String(block.metadata.progress));
            for (const thread of block.threads || []) {
              const customer = digits(thread.id);
              for (const msg of thread.messages || []) {
                try {
                  const from = digits(msg.from);
                  const direction = from && from === customer ? "inbound" : "outbound";
                  const result = storeChatMessage({
                    waId: customer,
                    direction,
                    msg,
                    status: historyStatus(direction, msg.history_context?.status),
                    countUnread: false,
                    notify: false,
                  });
                  if (result.result === "duplicate") console.log(`[webhook] duplicate ${msg?.id} ignored`);
                } catch (err: any) {
                  if (/UNIQUE constraint/i.test(String(err?.message))) console.log(`[webhook] duplicate ${msg?.id} ignored (already saved)`);
                  else throw err;
                }
              }
            }
          }
          // A follow-up history webhook can carry the media bytes/caption for an earlier placeholder.
          for (const msg of value.messages || []) {
            try {
              const from = digits(msg.from);
              const business = digits(value.metadata?.display_phone_number);
              const direction = business && from === business ? "outbound" : "inbound";
              storeChatMessage({
                waId: customerWaId(msg, value.metadata),
                direction,
                msg,
                status: historyStatus(direction, msg.history_context?.status),
                countUnread: false,
                notify: false,
              });
            } catch (err: any) {
              if (/UNIQUE constraint/i.test(String(err?.message))) console.log(`[webhook] duplicate ${msg?.id} ignored (already saved)`);
              else throw err;
            }
          }
          // Mark "seen" only after a real history payload was handled (progress, threads, or messages).
          // Decline-only / empty shells are logged above but do not prove sync in the UI.
          const hadProgress = (value.history || []).some((b: any) => b?.metadata?.progress !== undefined);
          const hadThreads = (value.history || []).some((b: any) => Array.isArray(b?.threads) && b.threads.length > 0);
          const hadMsgs = Array.isArray(value.messages) && value.messages.length > 0;
          if (hadProgress || hadThreads || hadMsgs) {
            Repo.setSetting("coexistence_history_seen", "true");
            console.log("[webhook] history sync chunk stored (coexistence_history_seen=true)");
          } else {
            console.log("[webhook] history field received without sync content; not marking coexistence_history_seen");
          }
        } catch (err: any) {
          if (/UNIQUE constraint/i.test(String(err?.message))) console.log("[webhook] duplicate history message ignored (already saved)");
          else { hadError = true; console.error("[webhook] could not save history:", err?.message || err); }
        }
        continue;
      }

      // Address-book names from the Business app. Removals are logged only — contacts and chats are never deleted.
      if (field === "smb_app_state_sync") {
        for (const item of value.state_sync || []) {
          if (item?.type !== "contact") continue;
          const waId = digits(item.contact?.phone_number);
          if (!waId) continue;
          if (item.action === "remove") {
            console.log(`[webhook] business-app contact remove for ${waId} ignored (CRM contact kept)`);
            continue;
          }
          const name = item.contact?.full_name || item.contact?.first_name;
          if (name) Repo.setContactName(waId, name);
          else Repo.findOrCreateContact(waId);
          Repo.setSetting("coexistence_contacts_seen", "true");
        }
        continue;
      }

      if (field === "account_update") {
        // Evidence only — never treat this as Coexistence "active" / fullyComplete.
        Repo.setSetting("coexistence_account_update_seen", "true");
        Repo.setSetting("coexistence_account_update_at", new Date().toISOString());
        console.log("[webhook] account_update received; logged only — no register/deregister/migrate");
        continue;
      }

      // ── Incoming customer messages ───────────────────────────────────
      for (const msg of value.messages || []) {
        try {
          const waId = digits(msg.from);
          if (!waId || !msg.id) continue;
          if (msg.type === "reaction" || msg.type === "system" || msg.type === "unsupported") {
            console.log(`[webhook] ${msg.type} event ${msg.id} not shown as a chat message`);
            continue;
          }
          const profile = (value.contacts || []).find((c: any) => digits(c.wa_id) === waId) || value.contacts?.[0];
          const result = storeChatMessage({ waId, name: profile?.profile?.name, direction: "inbound", msg, status: "RECEIVED", countUnread: true, notify: true });
          if (result.result === "duplicate") console.log(`[webhook] duplicate ${msg.id} ignored`);
          else if (result.result === "saved") {
            console.log(`[webhook] inbound message saved from ${waId}`);
            if (result.conversationId && msg.type === "text") scheduleAutoReply(result.conversationId, String(msg.id));
          }
        } catch (err: any) {
          // The unique index on the WhatsApp message id fired: a parallel retry already saved it. Not an error.
          if (/UNIQUE constraint/i.test(String(err?.message))) {
            console.log(`[webhook] duplicate ${msg?.id} ignored (already saved)`);
            continue;
          }
          hadError = true;
          console.error("[webhook] could not save inbound message:", err?.message || err);
        }
      }

      // ── Delivery / read status updates for OUR outbound messages ──────
      for (const st of value.statuses || []) {
        try {
          const next = String(st.status || "").toUpperCase(); // SENT | DELIVERED | READ | FAILED
          if (!["SENT", "DELIVERED", "READ", "FAILED"].includes(next)) continue;
          const reason =
            next === "FAILED"
              ? friendlyMetaError(st.errors?.[0]?.code, st.errors?.[0]?.error_data?.details || st.errors?.[0]?.message || st.errors?.[0]?.title || "WhatsApp could not deliver this message")
              : undefined;
          if (next === "FAILED") console.warn(`[webhook] message ${st.id} failed: ${reason}`);

          if (!Repo.findMessageByProviderId(st.id)) {
            // Usually our own send request has not finished saving the message yet. Park it; it is applied right after the save.
            Repo.stashStatus(st.id, next, reason);
            console.log(`[webhook] status ${next} for ${st.id} arrived before the message was saved — parked`);
            continue;
          }
          applyStatus(st.id, next, reason);
        } catch (err: any) {
          hadError = true;
          console.error("[webhook] could not apply status update:", err?.message || err);
        }
      }

      // ── Calling events (connect/terminate/reject) — only present on WABAs
      // with the Calling API enabled. Field names per Meta's Calling webhook docs.
      for (const callEvent of value.calls || []) {
        try {
          const mapped = mapCallEvent(callEvent);
          Repo.addCallEvent(callEvent?.id ? String(callEvent.id) : null, callEvent?.event ? String(callEvent.event) : null, callEvent);
          if (mapped) {
            const row = Repo.findCallByProviderId(mapped.providerCallId);
            if (row) {
              if (mapped.sdp) Repo.setCallAnswer(row.id, mapped.sdp);
              const updated = Repo.updateCallStatus(row.id, mapped.status);
              emit("call:status", { id: updated.id, status: updated.status, hasAnswer: !!mapped.sdp });
            }
          }
        } catch (err: any) {
          hadError = true;
          console.error("[webhook] could not save call event:", err?.message || err);
        }
        console.log("[webhook] call event received", callEvent?.event || "", callEvent?.status || "");
        emit("call:event", { id: callEvent?.id || null, event: callEvent?.event || null, status: callEvent?.status || null, hasAnswer: !!(callEvent?.session?.sdp || callEvent?.connection?.webrtc?.sdp) });
      }

      for (const e of value.errors || []) console.warn("[webhook] WhatsApp reported an error:", JSON.stringify(e));
    }
  }

  // Only acknowledge once everything is stored. If something failed we answer 500 so Meta
  // retries — safe, because duplicates are ignored above.
  res.sendStatus(hadError ? 500 : 200);
});
