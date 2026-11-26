import { config } from "../config";
import { Repo } from "../db/repo";
import { hashPassword, passwordProblem } from "./auth";

/**
 * Creates the first administrator ONLY when the users table is empty, using ADMIN_EMAIL / ADMIN_PASSWORD from .env.
 * The password is hashed immediately and is never logged. After the first start you can delete ADMIN_PASSWORD from .env.
 */
export function ensureBootstrapAdmin(): "created" | "exists" | "skipped" | "weak-password" {
  if (Repo.countUsers() > 0) return "exists";
  const { bootstrapAdminEmail: email, bootstrapAdminPassword: pw } = config.auth;
  if (!email || !pw) return "skipped";
  if (passwordProblem(pw)) return "weak-password";
  Repo.createUser(email, "Admin", "admin", hashPassword(pw));
  return "created";
}

/**
 * Optional Meta App Review demo agent. Enabled only when SEED_META_REVIEWER=true and email/password are set.
 * Creates the account if missing; does not overwrite an existing password.
 */
export function ensureMetaReviewer(): "created" | "exists" | "skipped" | "weak-password" {
  if (!config.auth.seedMetaReviewer) return "skipped";
  const email = config.auth.metaReviewerEmail;
  const pw = config.auth.metaReviewerPassword;
  if (!email || !pw) return "skipped";
  if (passwordProblem(pw)) return "weak-password";
  if (Repo.findUserByEmail(email)) return "exists";
  Repo.createUser(email, config.auth.metaReviewerName || "Meta Reviewer", "agent", hashPassword(pw));
  return "created";
}
