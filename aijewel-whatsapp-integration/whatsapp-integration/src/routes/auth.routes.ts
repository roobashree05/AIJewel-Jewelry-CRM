import { Router } from "express";
import { config } from "../config";
import { Repo } from "../db/repo";
import { hashPassword, verifyPassword, passwordProblem, signJwt, requireRole, actorOf } from "../auth/auth";

export const authRouter = Router();

// A fixed hash so an unknown e-mail takes as long to reject as a wrong password (no account enumeration by timing).
const DUMMY_HASH = hashPassword("not-a-real-password-0");

function issueSession(user: { id: string; email: string; name: string; role: "admin" | "agent" }, ip?: string) {
  Repo.touchLogin(user.id);
  Repo.logAudit(user.name, "Signed in", "User", user.id, ip);
  const profile = { id: user.id, email: user.email, name: user.name, role: user.role };
  return {
    token: signJwt(profile, config.auth.jwtSecret, config.auth.jwtExpiresMinutes),
    user: profile,
    expiresInMinutes: config.auth.jwtExpiresMinutes,
  };
}

// POST /api/auth/login  { email, password }  ->  { token, user }
authRouter.post("/login", (req, res) => {
  if (!config.auth.jwtSecret) return res.status(503).json({ error: "Login is not configured. Set JWT_SECRET in the backend .env." });
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const user = email ? Repo.findUserByEmail(email) : undefined;
  const ok = verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok || !user.active) {
    Repo.logAudit(email || "unknown", "Failed sign-in", "User", undefined, req.ip);
    return res.status(401).json({ error: "Wrong e-mail or password." });
  }
  res.json(issueSession(user, req.ip));
});

// POST /api/auth/register  { email, name, password }  -> agent account (only when ALLOW_PUBLIC_REGISTRATION=true)
authRouter.post("/register", (req, res) => {
  if (!config.auth.allowPublicRegistration) {
    return res.status(403).json({ error: "Self-registration is disabled. Ask an administrator to create your account." });
  }
  if (!config.auth.jwtSecret) return res.status(503).json({ error: "Login is not configured. Set JWT_SECRET in the backend .env." });
  const email = String(req.body?.email || "").trim().toLowerCase();
  const name = String(req.body?.name || "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: "A valid e-mail is required." });
  if (!name) return res.status(400).json({ error: "Name is required." });
  const problem = passwordProblem(String(req.body?.password || ""));
  if (problem) return res.status(400).json({ error: problem });
  if (Repo.findUserByEmail(email)) return res.status(409).json({ error: "A user with this e-mail already exists." });
  const created = Repo.createUser(email, name, "agent", hashPassword(String(req.body.password)));
  Repo.logAudit(created.name, "Registered account", "User", created.id, req.ip);
  res.status(201).json(issueSession(created, req.ip));
});

// POST /api/auth/logout — JWT is cleared by the client; this records the audit event when a session is present.
authRouter.post("/logout", (req, res) => {
  const u = (req as any).user;
  if (u) Repo.logAudit(u.name || u.email, "Signed out", "User", u.id, req.ip);
  res.json({ ok: true });
});

// GET /api/auth/me
authRouter.get("/me", (req, res) => {
  const user = (req as any).user || null;
  res.json({
    authRequired: config.auth.required,
    registrationOpen: config.auth.allowPublicRegistration === true,
    user,
  });
});

// POST /api/auth/change-password  { currentPassword, newPassword }
authRouter.post("/change-password", (req, res) => {
  const u = (req as any).user;
  if (!u) return res.status(401).json({ error: "Sign-in required." });
  const row = Repo.findUserById(u.id);
  if (!row || !verifyPassword(String(req.body?.currentPassword || ""), row.password_hash)) return res.status(400).json({ error: "Current password is wrong." });
  const problem = passwordProblem(String(req.body?.newPassword || ""));
  if (problem) return res.status(400).json({ error: problem });
  Repo.setUserPassword(row.id, hashPassword(String(req.body.newPassword)));
  Repo.logAudit(actorOf(req), "Changed own password", "User", row.id, req.ip);
  res.json({ ok: true });
});

// ── Administrator-only user management ──────────────────────────────────
authRouter.get("/users", requireRole("admin"), (_req, res) => res.json(Repo.listUsers()));

// POST /api/auth/users  { email, name, role: 'admin'|'agent', password }
authRouter.post("/users", requireRole("admin"), (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const name = String(req.body?.name || "").trim();
  const role = req.body?.role === "admin" ? "admin" : "agent";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: "A valid e-mail is required." });
  if (!name) return res.status(400).json({ error: "Name is required." });
  const problem = passwordProblem(String(req.body?.password || ""));
  if (problem) return res.status(400).json({ error: problem });
  if (Repo.findUserByEmail(email)) return res.status(409).json({ error: "A user with this e-mail already exists." });
  const u = Repo.createUser(email, name, role, hashPassword(String(req.body.password)));
  Repo.logAudit(actorOf(req), `Created user (${role})`, "User", u.id, req.ip);
  res.status(201).json({ id: u.id, email: u.email, name: u.name, role: u.role });
});

// POST /api/auth/users/:id/active  { active: boolean }
authRouter.post("/users/:id/active", requireRole("admin"), (req, res) => {
  const target = Repo.findUserById(req.params.id);
  if (!target) return res.status(404).json({ error: "User not found." });
  const me = (req as any).user;
  if (me && me.id === target.id && req.body?.active === false) return res.status(400).json({ error: "You cannot disable your own account." });
  Repo.setUserActive(target.id, !!req.body?.active);
  Repo.logAudit(actorOf(req), req.body?.active ? "Enabled user" : "Disabled user", "User", target.id, req.ip);
  res.json({ ok: true });
});
