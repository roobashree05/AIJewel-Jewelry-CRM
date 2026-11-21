import { Router } from "express";
import { actorOf } from "../auth/auth";
import { Repo } from "../db/repo";
import { parseCSV, toCSV } from "../utils/csv";
import { emit } from "../realtime/socket";

export const leadsRouter = Router();

function actor(req: any): string {
  return actorOf(req);
}

// GET /api/leads?search=&status=
leadsRouter.get("/", (req, res) => {
  const { search, status } = req.query as { search?: string; status?: string };
  const leads = Repo.listLeads({ search, status }).map((l: any) => ({ ...l, tags: safeTags(l.tags) }));
  res.json(leads);
});

// GET /api/leads/export?search=&status=  — real CSV of whatever matches the filters
leadsRouter.get("/export", (req, res) => {
  const { search, status } = req.query as { search?: string; status?: string };
  const leads = Repo.listLeads({ search, status });
  const headers = ["id", "name", "phone", "email", "shop", "location", "source", "status", "assigned_to", "notes", "last_contact", "next_follow_up", "created_at"];
  const csv = toCSV(headers, leads as any);
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", `attachment; filename="leads-export-${Date.now()}.csv"`);
  res.send(csv);
});

// GET /api/leads/:id
leadsRouter.get("/:id", (req, res) => {
  const lead = Repo.getLead(req.params.id);
  if (!lead) return res.status(404).json({ error: "Lead not found" });
  res.json({ ...lead, tags: safeTags(lead.tags as string) });
});

// POST /api/leads
leadsRouter.post("/", (req, res) => {
  const { name, phone, email, shop, location, source, status, assigned_to, notes, tags } = req.body || {};
  if (!name || !phone) return res.status(400).json({ error: "name and phone are required" });
  try {
    const result = Repo.createLead({ name, phone, email, shop, location, source, status, assigned_to, notes, tags });
    if (result.duplicate) {
      return res.status(409).json({ error: `Duplicate — ${result.duplicate.name} already exists with this phone`, lead: result.duplicate });
    }
    Repo.logAudit(actor(req), "Create Lead", "Lead", result.lead!.id, req.ip);
    emit("lead:new", result.lead);
    res.status(201).json({ ...result.lead, tags: safeTags(result.lead!.tags as string) });
  } catch (e: any) {
    res.status(400).json({ error: e.message || "Could not create lead" });
  }
});

// PUT /api/leads/:id
leadsRouter.put("/:id", (req, res) => {
  const updated = Repo.updateLead(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: "Lead not found" });
  Repo.logAudit(actor(req), "Update Lead", "Lead", req.params.id, req.ip);
  emit("lead:updated", updated);
  res.json({ ...updated, tags: safeTags(updated.tags as string) });
});

// DELETE /api/leads/:id
leadsRouter.delete("/:id", (req, res) => {
  const ok = Repo.deleteLead(req.params.id);
  if (!ok) return res.status(404).json({ error: "Lead not found" });
  Repo.logAudit(actor(req), "Delete Lead", "Lead", req.params.id, req.ip);
  emit("lead:deleted", { id: req.params.id });
  res.json({ ok: true });
});

// POST /api/leads/import   { csv: "<raw csv text>" }
// Real import: parses the actual uploaded CSV, validates required fields,
// skips duplicates (by phone) and invalid rows, and persists the rest.
leadsRouter.post("/import", (req, res) => {
  const { csv } = req.body || {};
  if (!csv || typeof csv !== "string") return res.status(400).json({ error: "csv (raw text) is required" });

  const rows = parseCSV(csv);
  if (!rows.length) return res.status(400).json({ error: "CSV appears to be empty" });

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (names: string[]) => names.map((n) => header.indexOf(n)).find((i) => i >= 0) ?? -1;
  const idx = {
    name: col(["name", "full name", "first name"]),
    phone: col(["phone", "phone number", "mobile"]),
    email: col(["email"]),
    shop: col(["shop", "company", "business"]),
    location: col(["location", "city"]),
    source: col(["source"]),
    status: col(["status"]),
    assigned: col(["assigned user", "assigned_to", "assigned"]),
    notes: col(["notes"]),
  };

  if (idx.name < 0 || idx.phone < 0) {
    return res.status(400).json({ error: "CSV must include at least a Name and Phone column" });
  }

  let added = 0, duplicates = 0, invalid = 0;
  const errors: { row: number; reason: string }[] = [];
  const addedLeads: any[] = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const name = (r[idx.name] || "").trim();
    const phone = (r[idx.phone] || "").trim();
    if (!name || !phone) { invalid++; errors.push({ row: i + 1, reason: "Missing name or phone" }); continue; }
    try {
      const result = Repo.createLead({
        name, phone,
        email: idx.email >= 0 ? r[idx.email] : undefined,
        shop: idx.shop >= 0 ? r[idx.shop] : undefined,
        location: idx.location >= 0 ? r[idx.location] : undefined,
        source: idx.source >= 0 && r[idx.source] ? r[idx.source] : "CSV_IMPORT",
        status: idx.status >= 0 && r[idx.status] ? r[idx.status] : "NEW",
        assigned_to: idx.assigned >= 0 ? r[idx.assigned] : undefined,
        notes: idx.notes >= 0 ? r[idx.notes] : undefined,
      });
      if (result.duplicate) { duplicates++; continue; }
      added++;
      addedLeads.push(result.lead);
    } catch (e: any) {
      invalid++;
      errors.push({ row: i + 1, reason: e.message || "Invalid row" });
    }
  }

  Repo.logAudit(actor(req), "Import Leads", "Lead", `bulk-${added}`, req.ip);
  if (added > 0) emit("lead:imported", { added });
  res.json({ total: rows.length - 1, added, duplicates, invalid, errors });
});

function safeTags(raw: any): string[] {
  if (Array.isArray(raw)) return raw;
  try { return JSON.parse(raw || "[]"); } catch { return []; }
}
