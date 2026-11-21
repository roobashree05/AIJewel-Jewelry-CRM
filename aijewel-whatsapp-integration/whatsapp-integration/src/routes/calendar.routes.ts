import { Router } from "express";
import { actorOf } from "../auth/auth";
import { Repo } from "../db/repo";
import { emit } from "../realtime/socket";

export const calendarRouter = Router();

function actor(req: any): string {
  return actorOf(req);
}

// GET /api/calendar
calendarRouter.get("/", (_req, res) => {
  res.json(Repo.listEvents());
});

// POST /api/calendar  { lead_id, customer_name, shop, event_date, event_time, type, notes }
calendarRouter.post("/", (req, res) => {
  const { event_date } = req.body || {};
  if (!event_date) return res.status(400).json({ error: "event_date is required" });
  const event = Repo.createEvent(req.body);
  Repo.logAudit(actor(req), "Create Meeting", "CalendarEvent", (event as any).id, req.ip);
  emit("event:new", event);
  res.status(201).json(event);
});

// PUT /api/calendar/:id
calendarRouter.put("/:id", (req, res) => {
  const updated = Repo.updateEvent(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: "Event not found" });
  Repo.logAudit(actor(req), "Update Meeting", "CalendarEvent", req.params.id, req.ip);
  emit("event:updated", updated);
  res.json(updated);
});

// DELETE /api/calendar/:id
calendarRouter.delete("/:id", (req, res) => {
  const ok = Repo.deleteEvent(req.params.id);
  if (!ok) return res.status(404).json({ error: "Event not found" });
  Repo.logAudit(actor(req), "Delete Meeting", "CalendarEvent", req.params.id, req.ip);
  emit("event:deleted", { id: req.params.id });
  res.json({ ok: true });
});
