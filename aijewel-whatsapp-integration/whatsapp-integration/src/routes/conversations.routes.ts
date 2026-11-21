import { Router } from "express";
import { actorOf } from "../auth/auth";
import { Repo } from "../db/repo";
import { getWhatsAppProvider } from "../providers";
import { emit } from "../realtime/socket";
import { applyStashedStatuses } from "../services/messageStatus";
import { activeMode } from "../connection/state";
import { config } from "../config";
import { sendBlockedReason } from "../utils/sendGuard";
import { toWhatsAppId } from "../utils/phone";
import { parseWhatsAppChat, resolveChatText, toSqlUtc, importProviderId, formatChatTxt, formatChatCsv } from "../utils/waChat";

export const conversationsRouter = Router();

// GET /api/conversations
conversationsRouter.get("/", (req, res) => {
  res.json(Repo.listConversations());
});

// ---------------- WhatsApp chat export -> CRM import ----------------

const looksLikePhone = (s: string) => /^\+?[\d\s\-()]{8,}$/.test(s);

// POST /api/conversations/import/preview  { text | fileBase64 }
// Reads the file and reports who is in it, so the CRM can ask "which one is you?".
conversationsRouter.post("/import/preview", (req, res) => {
  const src = resolveChatText(req.body);
  if (!src.text) return res.status(400).json({ error: src.error });
  const chat = parseWhatsAppChat(src.text);
  if (!chat.messages.length) {
    return res.status(422).json({ error: "No WhatsApp messages found in this file. Use WhatsApp > chat > Export chat (the .txt or .zip file)." });
  }
  const first = chat.messages[0], last = chat.messages[chat.messages.length - 1];
  const phoneName = chat.participants.find((p) => looksLikePhone(p.name));
  res.json({
    messageCount: chat.messages.length,
    participants: chat.participants,
    isGroup: chat.participants.length > 2,
    suggestedPhone: phoneName ? phoneName.name.replace(/\D/g, "") : null,
    firstAt: toSqlUtc(first, 0),
    lastAt: toSqlUtc(last, 0),
    skippedSystem: chat.skippedSystem,
    dateOrder: chat.dateOrder,
  });
});

// POST /api/conversations/import
//   { text | fileBase64, phone, countryCode, name, businessName, tzOffsetMinutes }
// Creates (or reuses) the contact + conversation and loads the exported
// history into it, so you can carry on chatting/replying from the CRM.
conversationsRouter.post("/import", (req, res) => {
  const { phone, countryCode, name, businessName } = req.body || {};
  const tz = Number.isFinite(Number(req.body?.tzOffsetMinutes)) ? Number(req.body.tzOffsetMinutes) : new Date().getTimezoneOffset();
  if (!phone) return res.status(400).json({ error: "Customer's WhatsApp number is required" });

  const src = resolveChatText(req.body);
  if (!src.text) return res.status(400).json({ error: src.error });
  const chat = parseWhatsAppChat(src.text);
  if (!chat.messages.length) return res.status(422).json({ error: "No WhatsApp messages found in this file." });
  if (chat.participants.length > 2) {
    return res.status(422).json({ error: "This looks like a group chat. Import a one-to-one customer chat instead." });
  }
  const names = chat.participants.map((p) => p.name);
  if (names.length >= 2 && !names.includes(businessName)) {
    return res.status(400).json({ error: "Choose which name in the chat is you (the business)." });
  }

  const waId = toWhatsAppId(phone, countryCode || "IN");
  if (!waId) return res.status(400).json({ error: "Invalid phone number for the given country" });

  const contact = Repo.findOrCreateContact(waId, name || names.find((n) => n !== businessName));
  const convo = Repo.findOrCreateConversation(contact.id);

  const seen = new Map<string, number>();
  const items = chat.messages.map((m) => {
    const direction = m.sender === businessName ? ("outbound" as const) : ("inbound" as const);
    const createdAt = toSqlUtc(m, tz);
    const key = createdAt + "|" + direction + "|" + m.text;
    const occurrence = seen.get(key) || 0;
    seen.set(key, occurrence + 1);
    return { direction, body: m.text, createdAt, providerId: importProviderId(waId, createdAt, direction, m.text, occurrence) };
  });

  const result = Repo.importMessages(convo.id, items);
  Repo.logAudit(actorOf(req), `Imported WhatsApp chat (${result.added} messages)`, "Conversation", convo.id, req.ip);
  emit("message:new", { conversationId: convo.id });
  res.status(201).json({
    conversationId: convo.id,
    contact,
    added: result.added,
    duplicates: result.duplicates,
    skippedSystem: chat.skippedSystem,
  });
});

// GET /api/conversations/:id/export?format=txt|csv&tz=<getTimezoneOffset>&me=<business name>
conversationsRouter.get("/:id/export", (req, res) => {
  const convo = Repo.getConversation(req.params.id) as any;
  if (!convo) return res.status(404).json({ error: "Not found" });
  const tz = Number.isFinite(Number(req.query.tz)) ? Number(req.query.tz) : new Date().getTimezoneOffset();
  const contactName = convo.contact_name || "+" + convo.contact_wa_id;
  const businessName = (req.query.me as string) || "AIJewel";
  const msgs = Repo.listMessages(convo.id);
  const csv = req.query.format === "csv";
  const body = csv
    ? formatChatCsv(msgs, { contactName, businessName, tzOffsetMinutes: tz })
    : formatChatTxt(msgs, { contactName, businessName, tzOffsetMinutes: tz });
  const safe = String(contactName).replace(/[^\w\-+ ]+/g, "").trim() || "chat";
  res.setHeader("Content-Type", csv ? "text/csv; charset=utf-8" : "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="WhatsApp Chat with ${safe}.${csv ? "csv" : "txt"}"`);
  Repo.logAudit(actorOf(req), "Exported WhatsApp chat", "Conversation", convo.id, req.ip);
  res.send(body);
});

// GET /api/conversations/:id
conversationsRouter.get("/:id", (req, res) => {
  const convo = Repo.getConversation(req.params.id);
  if (!convo) return res.status(404).json({ error: "Not found" });
  const messages = Repo.listMessages(req.params.id);
  res.json({ ...convo, messages });
});

// POST /api/conversations/:id/read
conversationsRouter.post("/:id/read", async (req, res) => {
  Repo.markConversationRead(req.params.id);
  // Opt-in (SEND_READ_RECEIPTS=true): tell WhatsApp the customer's latest real message was read (blue ticks).
  // Only genuine Meta message ids ("wamid...") qualify; imported chat history and demo messages are skipped.
  if (config.sendReadReceipts && activeMode() === "cloud") {
    const convo = Repo.getConversation(req.params.id) as any;
    if (convo && !sendBlockedReason(convo.contact_wa_id)) {
      const lastIn = Repo.listMessages(req.params.id).filter((m) => m.direction === "inbound" && (m.provider_message_id || "").startsWith("wamid.")).pop();
      if (lastIn?.provider_message_id) {
        try { await getWhatsAppProvider().markAsRead(lastIn.provider_message_id); } catch (e: any) { console.warn("[read-receipt] not sent:", e?.message); }
      }
    }
  }
  res.json({ ok: true });
});

export const messagesRouter = Router();

// POST /api/messages  { conversationId, body }
messagesRouter.post("/", async (req, res) => {
  const { conversationId } = req.body || {};
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  if (!conversationId || typeof conversationId !== "string" || !body) return res.status(400).json({ error: "conversationId and body are required" });
  if (body.length > 4096) return res.status(400).json({ error: `Message is too long (${body.length} characters). WhatsApp allows at most 4096.` });

  const convo = Repo.getConversation(conversationId) as any;
  if (!convo) return res.status(404).json({ error: "Conversation not found" });

  // Safe-testing guard: with SEND_ALLOWLIST set, real messages only go to the listed numbers (demo mode is exempt: it sends nothing).
  const blocked = activeMode() === "mock" ? null : sendBlockedReason(convo.contact_wa_id);
  if (blocked) return res.status(403).json({ error: blocked });

  // A provider that is misconfigured throws instead of returning — turn that into a clear FAILED result
  // (otherwise the request would hang and the CRM would show nothing).
  let result: { providerMessageId: string; status: "SENT" | "FAILED"; error?: string };
  try {
    result = await getWhatsAppProvider().sendMessage(convo.contact_wa_id, body);
  } catch (e: any) {
    result = { providerMessageId: "", status: "FAILED", error: e?.message || "WhatsApp provider error" };
  }

  // SENT = the provider accepted it. DELIVERED / READ only ever arrive later from the provider itself.
  // Demo mode never reaches WhatsApp — store it honestly as DEMO instead of SENT.
  const savedStatus = result.status === "SENT" && activeMode() === "mock" ? "DEMO" : result.status;
  let saved = Repo.addMessage(conversationId, "outbound", body, result.providerMessageId || undefined, savedStatus, undefined, result.status === "FAILED" ? result.error : undefined);
  // A delivered/read status may already have arrived while this request was still being saved.
  if (result.providerMessageId && savedStatus === "SENT") {
    const caught = applyStashedStatuses(result.providerMessageId);
    if (caught) saved = caught;
  }
  emit("message:new", { conversationId, message: saved, error: result.status === "FAILED" ? result.error : undefined });
  if (result.status === "FAILED") console.warn(`[send] message to conversation ${conversationId} failed: ${result.error}`);
  Repo.logAudit(actorOf(req), "Sent WhatsApp Message", "Conversation", conversationId, req.ip);

  if (result.status === "FAILED") {
    return res.status(502).json({ error: result.error || "WhatsApp could not send this message", message: saved });
  }
  res.status(201).json(saved);
});

// POST /api/messages/template  { conversationId, templateName, languageCode?, params? }
// WhatsApp only allows free-form messages within 24 hours of the customer's last message. After that (or to start a
// conversation) only a template that Meta has APPROVED can be sent. Create/approve templates in Meta > WhatsApp Manager.
messagesRouter.post("/template", async (req, res) => {
  const { conversationId } = req.body || {};
  const templateName = typeof req.body?.templateName === "string" ? req.body.templateName.trim() : "";
  const languageCode = typeof req.body?.languageCode === "string" && req.body.languageCode.trim() ? req.body.languageCode.trim() : "en";
  const params: string[] = Array.isArray(req.body?.params) ? req.body.params.map((p: any) => String(p)) : [];
  if (!conversationId || typeof conversationId !== "string" || !templateName) return res.status(400).json({ error: "conversationId and templateName are required." });
  if (!/^[a-z0-9_]{1,512}$/.test(templateName)) return res.status(400).json({ error: "templateName must be the approved template's exact name (lowercase letters, digits and underscores)." });
  if (!/^[a-z]{2,3}(_[A-Za-z]{2,4})?$/.test(languageCode)) return res.status(400).json({ error: "languageCode must look like en, en_US or ta." });
  if (params.length > 20 || params.some((p) => p.length > 1024)) return res.status(400).json({ error: "Too many or too long template parameters." });

  const convo = Repo.getConversation(conversationId) as any;
  if (!convo) return res.status(404).json({ error: "Conversation not found" });
  if (activeMode() === "qr") return res.status(400).json({ error: "Templates need the official Meta Cloud API connection." });
  const blocked = activeMode() === "mock" ? null : sendBlockedReason(convo.contact_wa_id);
  if (blocked) return res.status(403).json({ error: blocked });

  let result: { providerMessageId: string; status: "SENT" | "FAILED"; error?: string };
  try {
    result = await getWhatsAppProvider().sendTemplate(convo.contact_wa_id, templateName, languageCode, params);
  } catch (e: any) {
    result = { providerMessageId: "", status: "FAILED", error: e?.message || "WhatsApp provider error" };
  }
  const savedStatus = result.status === "SENT" && activeMode() === "mock" ? "DEMO" : result.status;
  const label = `[Template: ${templateName}]` + (params.length ? " " + params.join(" | ") : "");
  let saved = Repo.addMessage(conversationId, "outbound", label, result.providerMessageId || undefined, savedStatus, undefined, result.status === "FAILED" ? result.error : undefined);
  if (result.providerMessageId && savedStatus === "SENT") {
    const caught = applyStashedStatuses(result.providerMessageId);
    if (caught) saved = caught;
  }
  emit("message:new", { conversationId, message: saved, error: result.status === "FAILED" ? result.error : undefined });
  Repo.logAudit(actorOf(req), "Sent WhatsApp template", "Conversation", conversationId, req.ip);
  if (result.status === "FAILED") return res.status(502).json({ error: result.error || "WhatsApp could not send this template", message: saved });
  res.status(201).json(saved);
});
