import crypto from "crypto";

/**
 * AES-256-GCM encryption for the few secrets that may be saved in the database
 * (the Meta access token entered on the CRM "Connect WhatsApp" screen).
 * The key comes from APP_ENCRYPTION_KEY and is never stored with the data.
 * Format: enc:v1:<iv>.<tag>.<ciphertext>  (all base64url)
 */
const PREFIX = "enc:v1:";
const b64 = (b: Buffer) => b.toString("base64url");
const fromB64 = (s: string) => Buffer.from(s, "base64url");

function keyFrom(secret: string): Buffer {
  return crypto.scryptSync(secret, "aijewel-secret-store-v1", 32);
}

export const isEncrypted = (v: string | null | undefined): boolean => !!v && v.startsWith(PREFIX);

export function encryptSecret(plain: string, secret: string): string {
  if (!secret || secret.length < 16) throw new Error("APP_ENCRYPTION_KEY must be at least 16 characters.");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return PREFIX + b64(iv) + "." + b64(cipher.getAuthTag()) + "." + b64(enc);
}

/** Returns the plain text, or null when the key is missing/wrong or the data was tampered with. */
export function decryptSecret(stored: string, secret: string): string | null {
  if (!isEncrypted(stored)) return stored; // older plain-text value: still readable so nothing is lost
  if (!secret) return null;
  try {
    const [iv, tag, data] = stored.slice(PREFIX.length).split(".");
    const d = crypto.createDecipheriv("aes-256-gcm", keyFrom(secret), fromB64(iv));
    d.setAuthTag(fromB64(tag));
    return Buffer.concat([d.update(fromB64(data)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Replaces every occurrence of the given secrets in a text, for log lines and error messages. */
export function redact(text: string, secrets: (string | undefined)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join("[redacted]");
  return out;
}
