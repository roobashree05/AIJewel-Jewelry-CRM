import { Router } from "express";
import { actorOf } from "../auth/auth";
import { Repo } from "../db/repo";
import { emit } from "../realtime/socket";

export const kbRouter = Router();

function actor(req: any): string {
  return actorOf(req);
}

// GET /api/kb?search=
kbRouter.get("/", (req, res) => {
  res.json(Repo.listArticles(req.query.search as string | undefined));
});

// POST /api/kb  { title, category, content, status }
kbRouter.post("/", (req, res) => {
  const { title, content } = req.body || {};
  if (!title || !content) return res.status(400).json({ error: "title and content are required" });
  const article = Repo.createArticle(req.body);
  Repo.logAudit(actor(req), "Create Knowledge Article", "KBArticle", (article as any).id, req.ip);
  emit("kb:new", article);
  res.status(201).json(article);
});

// PUT /api/kb/:id
kbRouter.put("/:id", (req, res) => {
  const updated = Repo.updateArticle(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: "Article not found" });
  Repo.logAudit(actor(req), "Update Knowledge Article", "KBArticle", req.params.id, req.ip);
  emit("kb:updated", updated);
  res.json(updated);
});

// DELETE /api/kb/:id
kbRouter.delete("/:id", (req, res) => {
  const ok = Repo.deleteArticle(req.params.id);
  if (!ok) return res.status(404).json({ error: "Article not found" });
  Repo.logAudit(actor(req), "Delete Knowledge Article", "KBArticle", req.params.id, req.ip);
  emit("kb:deleted", { id: req.params.id });
  res.json({ ok: true });
});
