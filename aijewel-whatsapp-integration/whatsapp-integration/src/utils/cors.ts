import { config } from "../config";

/**
 * Which browser origins may call this API / connect to Socket.IO.
 * - no Origin header (server-to-server, curl, Meta's webhook calls) -> allowed
 * - development: localhost / 127.0.0.1 on any port, and file:// pages (Origin "null") -> allowed (local CRM)
 * - production (NODE_ENV=production): ONLY origins listed in CORS_ORIGINS (comma separated, e.g. https://crm.example.com)
 * - in every mode, anything listed in CORS_ORIGINS is allowed
 */
function isPublicBaseOrigin(origin: string): boolean {
  if (!config.publicBaseUrl) return false;
  try {
    return new URL(origin).origin === new URL(config.publicBaseUrl).origin;
  } catch {
    return false;
  }
}

export function isAllowedOrigin(origin?: string | null): boolean {
  if (!origin) return true;
  const listed = config.corsOrigins.includes(origin.replace(/\/+$/, ""));
  if (isPublicBaseOrigin(origin)) return true;
  if (config.nodeEnv === "production") return listed;
  if (origin === "null") return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) return true;
  return listed;
}
