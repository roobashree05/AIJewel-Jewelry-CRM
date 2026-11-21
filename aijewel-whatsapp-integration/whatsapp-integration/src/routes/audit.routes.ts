import { Router } from "express";
import { Repo } from "../db/repo";

export const auditRouter = Router();

// GET /api/audit — real recorded actions only (leads created/updated/
// deleted/imported today; messages and calls log their own audit entries
// via their existing routes).
auditRouter.get("/", (req, res) => {
  const limit = Math.min(parseInt((req.query.limit as string) || "100", 10) || 100, 500);
  res.json(Repo.listAudit(limit));
});
