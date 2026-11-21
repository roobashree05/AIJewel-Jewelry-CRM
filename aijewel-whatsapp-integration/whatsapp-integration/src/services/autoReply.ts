import { config } from "../config";
import { Repo } from "../db/repo";
import { getWhatsAppProvider } from "../providers";
import { activeMode } from "../connection/state";
import { sendBlockedReason } from "../utils/sendGuard";
import { applyStashedStatuses } from "./messageStatus";
import { aiStatus, generateReplyDraft, AiError } from "./ai";
import { emit } from "../realtime/socket";

const STOP = new Set(["the", "and", "for", "you", "your", "with", "that", "this", "have", "what", "are", "can", "does", "how", "please", "hello", "thanks", "thank"]);
const words = (t: string) => (t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w));
const inflight = new Set<string>();

function relevantArticles(customerText: string) {
  const published = Repo.listArticles().filter((a: any) => a.status === "Published");
  const q = new Set(words(customerText));
  const scored = published
    .map((a: any) => {
      const hay = new Set(words(`${a.title} ${a.category || ""} ${a.content}`));
      let score = 0;
      q.forEach((w) => { if (hay.has(w)) score++; });
      return { a, score };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score)
    .slice(0, 5)
    .map((x) => x.a);
  return scored.length ? scored : published.slice(0, 3);
}

export function autoReplyEnabled(): boolean {
  const saved = Repo.getSetting("ai_auto_reply");
  if (saved === "true") return true;
  if (saved === "false") return false;
  return config.ai.autoReply === true;
}

export function setAutoReplyEnabled(on: boolean) {
  Repo.setSetting("ai_auto_reply", on ? "true" : "false");
}

function alreadyReplied(inboundProviderId: string): boolean {
  return Repo.getSetting("ai_auto_replied:" + inboundProviderId) === "1";
}

function markReplied(inboundProviderId: string) {
  Repo.setSetting("ai_auto_replied:" + inboundProviderId, "1");
}

/**
 * Generates an AI answer and sends it on WhatsApp for one unanswered customer message.
 * Safe to call more than once for the same inbound id — only the first send runs.
 */
export async function autoReplyToInbound(input: {
  conversationId: string;
  inboundProviderId?: string | null;
}): Promise<{ sent: boolean; reason?: string; reply?: string }> {
  if (!autoReplyEnabled()) return { sent: false, reason: "auto_reply_off" };
  if (!aiStatus().configured) return { sent: false, reason: "ai_not_configured" };

  const conversationId = String(input.conversationId || "");
  if (!conversationId) return { sent: false, reason: "missing_conversation" };

  const inboundId = input.inboundProviderId ? String(input.inboundProviderId) : "";
  const lockKey = inboundId || conversationId;
  if (inflight.has(lockKey)) return { sent: false, reason: "in_flight" };
  if (inboundId && alreadyReplied(inboundId)) return { sent: false, reason: "already_replied" };

  const convo = Repo.getConversation(conversationId) as any;
  if (!convo) return { sent: false, reason: "conversation_not_found" };

  const recent = Repo.listMessages(conversationId).slice(-20);
  if (!recent.length) return { sent: false, reason: "empty" };
  const last = recent[recent.length - 1];
  if (last.direction !== "inbound") return { sent: false, reason: "already_answered" };
  const body = String(last.body || "").trim();
  if (!body || body.startsWith("[")) return { sent: false, reason: "not_text_question" };

  const blocked = activeMode() === "mock" ? null : sendBlockedReason(convo.contact_wa_id);
  if (blocked) return { sent: false, reason: "allowlist" };

  inflight.add(lockKey);
  try {
    if (inboundId) markReplied(inboundId);
    else if (last.provider_message_id) markReplied(String(last.provider_message_id));

    const lastCustomerText = recent.filter((m) => m.direction === "inbound").slice(-3).map((m) => m.body || "").join(" ");
    const articles = relevantArticles(lastCustomerText || body);
    const reply = await generateReplyDraft({
      contactName: convo.contact_name || null,
      messages: recent,
      articles: articles.map((a: any) => ({ title: a.title, category: a.category, content: a.content })),
      autoSend: true,
    });

    let result: { providerMessageId: string; status: "SENT" | "FAILED"; error?: string };
    try {
      result = await getWhatsAppProvider().sendMessage(convo.contact_wa_id, reply);
    } catch (e: any) {
      result = { providerMessageId: "", status: "FAILED", error: e?.message || "WhatsApp provider error" };
    }

    const savedStatus = result.status === "SENT" && activeMode() === "mock" ? "DEMO" : result.status;
    let saved = Repo.addMessage(
      conversationId,
      "outbound",
      reply,
      result.providerMessageId || undefined,
      savedStatus,
      undefined,
      result.status === "FAILED" ? result.error : undefined,
      false
    );
    if (result.providerMessageId && savedStatus === "SENT") {
      const caught = applyStashedStatuses(result.providerMessageId);
      if (caught) saved = caught;
    }
    emit("message:new", { conversationId, message: saved, error: result.status === "FAILED" ? result.error : undefined });
    Repo.logAudit("system", "AI auto-replied on WhatsApp", "Conversation", conversationId);

    if (result.status === "FAILED") {
      console.warn("[ai-auto] send failed:", result.error);
      return { sent: false, reason: result.error || "send_failed", reply };
    }
    console.log(`[ai-auto] replied in conversation ${conversationId}`);
    return { sent: true, reply };
  } catch (e: any) {
    if (e instanceof AiError) {
      console.warn("[ai-auto]", e.code, e.message);
      return { sent: false, reason: e.message };
    }
    console.error("[ai-auto] unexpected:", e?.message || e);
    return { sent: false, reason: "unexpected" };
  } finally {
    inflight.delete(lockKey);
  }
}

/** Fire-and-forget after an inbound webhook save. Never throws into the webhook. */
export function scheduleAutoReply(conversationId: string, inboundProviderId: string) {
  if (!autoReplyEnabled() || !aiStatus().configured) return;
  setImmediate(() => {
    autoReplyToInbound({ conversationId, inboundProviderId }).catch((e) => {
      console.error("[ai-auto] schedule failed:", e?.message || e);
    });
  });
}
