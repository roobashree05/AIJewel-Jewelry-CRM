import { config } from "../config";
import { Repo } from "../db/repo";
import { decryptSecret, encryptSecret, isEncrypted } from "../utils/secrets";
import { chooseActiveToken, inspectAccessToken } from "../utils/metaAuth";

/** mock = demo only · qr = linked device (WhatsApp Web style) · cloud = official Meta Cloud API (number + OTP) */
export type WaMode = "mock" | "qr" | "cloud";

export function activeMode(): WaMode {
  const m = Repo.getSetting("wa_mode");
  if (m === "mock" || m === "qr" || m === "cloud") return m;
  return config.whatsappProvider === "meta" ? "cloud" : "mock";
}

export function setMode(m: WaMode) {
  Repo.setSetting("wa_mode", m);
}

/**
 * Values saved from the CRM fill in whatever .env leaves empty.
 * The access token itself is chosen later by resolveMetaAccessToken(), which will not
 * replace a valid saved coexistence token with an expired META_ACCESS_TOKEN.
 */
export function applyStoredConfig() {
  const waba = Repo.getSetting("meta_waba_id");
  const storedToken = Repo.getSetting("meta_access_token");
  let token: string | null = null;
  if (storedToken) {
    token = decryptSecret(storedToken, config.security.encryptionKey);
    if (token === null) console.warn("[config] A Meta token is saved in the database but cannot be decrypted (APP_ENCRYPTION_KEY missing or changed). Put META_ACCESS_TOKEN in .env instead.");
    // An older plain-text token is upgraded to encrypted storage as soon as a key is configured.
    else if (!isEncrypted(storedToken) && config.security.encryptionKey) Repo.setSetting("meta_access_token", encryptSecret(token, config.security.encryptionKey));
  }
  const pid = Repo.getSetting("meta_phone_number_id");
  const calling = Repo.getSetting("calling_enabled");
  if (waba && !config.meta.wabaId) config.meta.wabaId = waba;
  if (token && !config.meta.accessToken) config.meta.accessToken = token;
  if (pid && !config.meta.phoneNumberId) config.meta.phoneNumberId = pid;
  if (calling !== null) config.calling.enabled = calling === "true";
}

/**
 * Saves a Meta token from the CRM credential form or from Embedded Signup.
 * With APP_ENCRYPTION_KEY set it is stored encrypted; without a key it is NOT written to the database.
 * Returns whether it was persisted. The token is never logged.
 */
export function persistAccessToken(token: string, origin: "coexistence" | "credentials"): boolean {
  if (!config.security.encryptionKey) return false;
  Repo.setSetting("meta_access_token", encryptSecret(token, config.security.encryptionKey));
  Repo.setSetting("meta_token_origin", origin);
  return true;
}

/**
 * Loads the token Meta will actually use.
 * A rejected META_ACCESS_TOKEN does not replace a valid coexistence token saved in the database.
 * Authentication failure does not mark the phone number connected.
 */
export async function resolveMetaAccessToken(): Promise<{ authenticated: boolean; source: "none" | "env" | "stored"; message: string }> {
  const envToken = (process.env.META_ACCESS_TOKEN || "").trim();
  const storedRaw = Repo.getSetting("meta_access_token");
  const storedOrigin = Repo.getSetting("meta_token_origin");
  let storedToken = "";
  if (storedRaw) {
    const plain = decryptSecret(storedRaw, config.security.encryptionKey);
    if (plain && isEncrypted(storedRaw) === false && config.security.encryptionKey) {
      Repo.setSetting("meta_access_token", encryptSecret(plain, config.security.encryptionKey));
    }
    if (plain) storedToken = plain;
    else console.warn("[config] A Meta token is saved in the database but cannot be decrypted (APP_ENCRYPTION_KEY missing or changed). It was not used.");
  }
  const inspect = (token: string) => inspectAccessToken({
    token,
    appId: config.meta.appId,
    appSecret: config.meta.appSecret,
    phoneNumberId: config.meta.phoneNumberId,
    graphApiVersion: config.meta.graphApiVersion,
  });
  const env = envToken ? await inspect(envToken) : null;
  const stored = storedToken ? await inspect(storedToken) : null;
  const choice = chooseActiveToken({ env, stored, storedOrigin });
  if (choice.use === "stored") config.meta.accessToken = storedToken;
  else if (choice.use === "env") config.meta.accessToken = envToken;
  else if (envToken) config.meta.accessToken = envToken;
  config.meta.tokenAuthenticated = choice.use !== "none";
  config.meta.tokenSource = choice.use;
  config.meta.tokenMessage = choice.reason;
  if (!config.meta.tokenAuthenticated) console.warn("[meta-auth] " + choice.reason);
  else console.log("[meta-auth] " + choice.reason);
  return { authenticated: config.meta.tokenAuthenticated, source: choice.use, message: choice.reason };
}
