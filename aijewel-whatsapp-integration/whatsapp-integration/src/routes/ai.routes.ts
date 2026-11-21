import { Router } from "express";
import { actorOf } from "../auth/auth";
import { Repo } from "../db/repo";
import { aiStatus, generateReplyDraft, AiError } from "../services/ai";
import { autoReplyEnabled, setAutoReplyEnabled, autoReplyToInbound } from "../services/autoReply";

export const aiRouter = Router();

// GET /api/ai/status — whether AI is configured (never returns the key)
aiRouter.get("/status", (_req, res) => res.json({ ...aiStatus(), autoReply: autoReplyEnabled() }));

const STOP = new Set(["the", "and", "for", "you", "your", "with", "that", "this", "have", "what", "are", "can", "does", "how", "please", "hello", "thanks", "thank"]);
const words = (t: string) => (t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w));

/** Picks the Published knowledge-base articles most relevant to what the customer just said. */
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

aiRouter.post("/auto-reply", (req, res) => {
  if (req.body?.enabled === false || req.body?.enabled === "false" || req.body?.enabled === 0) {
    setAutoReplyEnabled(false);
    return res.json({ ok: true, autoReply: false });
  }
  if (req.body?.enabled === true || req.body?.enabled === "true" || req.body?.enabled === 1) {
    setAutoReplyEnabled(true);
    return res.json({ ok: true, autoReply: true });
  }
  res.status(400).json({ error: "enabled must be true or false." });
});

// POST /api/ai/reply  { conversationId }  →  { reply }
// Only DRAFTS text when auto-send is not requested.
aiRouter.post("/reply", async (req, res) => {
  const conversationId = String(req.body?.conversationId || "");
  const send = req.body?.send === true;
  if (!conversationId) return res.status(400).json({ error: "conversationId is required." });
  if (!aiStatus().configured) {
    return res.status(503).json({ code: "AI_NOT_CONFIGURED", error: "AI Reply is not configured. Set ANTHROPIC_API_KEY in the backend .env file and restart the backend." });
  }

  if (send) {
    const out = await autoReplyToInbound({ conversationId });
    if (out.sent) {
      Repo.logAudit(actorOf(req), "AI auto-replied on WhatsApp", "Conversation", conversationId, req.ip);
      return res.json({ reply: out.reply, sent: true });
    }
    return res.status(422).json({ error: out.reason || "Could not auto-reply.", sent: false, reply: out.reply || null });
  }

  const convo = Repo.getConversation(conversationId) as any;
  if (!convo) return res.status(404).json({ error: "Conversation not found." });

  const recent = Repo.listMessages(conversationId).slice(-20);
  if (!recent.length) return res.status(422).json({ error: "There are no messages in this conversation yet, so there is nothing to reply to." });

  const lastCustomerText = recent.filter((m) => m.direction === "inbound").slice(-3).map((m) => m.body || "").join(" ");
  const articles = relevantArticles(lastCustomerText || recent[recent.length - 1].body || "");

  try {
    const reply = await generateReplyDraft({
      contactName: convo.contact_name || null,
      messages: recent,
      articles: articles.map((a: any) => ({ title: a.title, category: a.category, content: a.content })),
    });
    Repo.logAudit(actorOf(req), "Generated AI reply draft", "Conversation", conversationId, req.ip);
    res.json({ reply, usedArticles: articles.map((a: any) => a.title), sent: false });
  } catch (e: any) {
    if (e instanceof AiError) return res.status(e.httpStatus).json({ code: e.code, error: e.message });
    console.error("[ai] unexpected:", e);
    res.status(500).json({ error: "Unexpected error while generating the reply." });
  }
});
