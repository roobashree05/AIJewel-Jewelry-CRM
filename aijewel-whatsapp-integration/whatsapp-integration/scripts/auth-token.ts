/**
 * Prints a sign-in token for an EXISTING user, for tools that cannot show a login form (Postman, curl, or the CRM's
 * js/config.js while the CRM has no login screen).  Usage:  npm run auth:token -- you@example.com
 * The token is printed once to your own terminal and is never written to a file or a log.
 * Treat it like a password: anyone who has it can use the CRM API until it expires (JWT_EXPIRES_MINUTES).
 */
import "../src/db/db";
import { config } from "../src/config";
import { Repo } from "../src/db/repo";
import { signJwt } from "../src/auth/auth";

const email = (process.argv[2] || "").trim().toLowerCase();
if (!email) { console.error("Usage: npm run auth:token -- <email>"); process.exit(1); }
if (config.auth.jwtSecret.length < 32) { console.error("Set JWT_SECRET (32+ characters) in .env first."); process.exit(1); }
const u = Repo.findUserByEmail(email);
if (!u || !u.active) { console.error("No active user with that e-mail. Create the first admin with ADMIN_EMAIL / ADMIN_PASSWORD and start the backend once."); process.exit(1); }
console.log(signJwt({ id: u.id, email: u.email, name: u.name, role: u.role }, config.auth.jwtSecret, config.auth.jwtExpiresMinutes));
