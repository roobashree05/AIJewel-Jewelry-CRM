import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import { config } from "../config";

/**
 * Login + JWT with Node's built-in crypto only (no extra packages).
 * - Passwords: scrypt with a per-user random salt.
 * - Tokens: HS256 JWT, always with an expiry. Tokens with another algorithm (incl. "none") are rejected.
 */
export type Role = "admin" | "agent";
export interface AuthUser { id: string; email: string; name: string; role: Role }

// ── passwords ─────────────────────────────────────────────────────────────
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, salt, hash] = (stored || "").split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = crypto.scryptSync(password, Buffer.from(salt, "base64url"), expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** At least 10 characters, with letters and digits. Returns a message when the password is too weak. */
export function passwordProblem(p: string): string | null {
  if (typeof p !== "string" || p.length < 10) return "Password must be at least 10 characters.";
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return "Password must contain letters and numbers.";
  return null;
}

// ── JWT (HS256) ───────────────────────────────────────────────────────────
const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const mac = (data: string, secret: string) => crypto.createHmac("sha256", secret).update(data).digest("base64url");

export function signJwt(user: AuthUser, secret: string, expiresMinutes: number, nowSec = Math.floor(Date.now() / 1000)): string {
  if (!secret || secret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters.");
  const head = enc({ alg: "HS256", typ: "JWT" });
  const body = enc({ sub: user.id, email: user.email, name: user.name, role: user.role, iat: nowSec, exp: nowSec + expiresMinutes * 60 });
  return `${head}.${body}.${mac(`${head}.${body}`, secret)}`;
}

export function verifyJwt(token: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): AuthUser | null {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (header.alg !== "HS256") return null; // blocks alg:none and algorithm-swap tricks
    const good = mac(`${parts[0]}.${parts[1]}`, secret);
    const a = Buffer.from(good), b = Buffer.from(parts[2]);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const p = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (typeof p.exp !== "number" || p.exp <= nowSec) return null;
    if (p.role !== "admin" && p.role !== "agent") return null;
    return { id: String(p.sub), email: String(p.email), name: String(p.name || ""), role: p.role };
  } catch {
    return null;
  }
}

// ── Express middleware ────────────────────────────────────────────────────
export function bearerToken(h?: string | null): string {
  const m = /^Bearer\s+(.+)$/i.exec(h || "");
  return m ? m[1].trim() : "";
}

/**
 * AUTH_REQUIRED=true  -> every protected route needs a valid token (401 otherwise).
 * AUTH_REQUIRED=false -> local development: requests pass, and the audit "actor" falls back to the
 *                        X-Actor header / "Admin" exactly as before. Never run production like this.
 */
export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const token = bearerToken(req.header("authorization"));
  const user = token ? verifyJwt(token, config.auth.jwtSecret) : null;
  if (user) (req as any).user = user;
  if (config.auth.required && !user) {
    return res.status(401).json({ error: token ? "Your session has expired or is invalid. Please sign in again." : "Sign-in required." });
  }
  next();
}

/** Reads the token if there is one but never blocks. Used on /api/auth, where login itself must be reachable. */
export function attachUser(req: Request, _res: Response, next: NextFunction) {
  const token = bearerToken(req.header("authorization"));
  const user = token ? verifyJwt(token, config.auth.jwtSecret) : null;
  if (user) (req as any).user = user;
  next();
}

export function requireRole(role: Role) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!config.auth.required) return next(); // local development
    const u: AuthUser | undefined = (req as any).user;
    if (!u) return res.status(401).json({ error: "Sign-in required." });
    if (role === "admin" && u.role !== "admin") return res.status(403).json({ error: "Only an administrator can do this." });
    next();
  };
}

/** Who did this? With login on, it is the signed-in user, never a header the browser can fake. */
export function actorOf(req: Request): string {
  const u: AuthUser | undefined = (req as any).user;
  if (u) return u.name || u.email;
  if (config.auth.required) return "Unknown";
  const h = req.header ? (req.header("X-Actor") as string | undefined) : undefined;
  return (h && h.slice(0, 80)) || "Admin";
}
