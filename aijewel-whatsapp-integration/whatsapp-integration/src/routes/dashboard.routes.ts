import { Router } from "express";
import { Repo } from "../db/repo";

export const dashboardRouter = Router();

// GET /api/dashboard/stats — every number here is a live COUNT(*) against
// the real SQLite tables. An empty database returns all zeros.
dashboardRouter.get("/stats", (_req, res) => {
  res.json(Repo.dashboardStats());
});
