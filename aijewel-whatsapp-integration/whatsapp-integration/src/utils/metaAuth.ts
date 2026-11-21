import axios from "axios";
import { redactSecrets } from "./coexistence";

/** Direct Cloud API calls need both. An Embedded Signup business token is a different credential and is not checked by name. */
export const WHATSAPP_TOKEN_SCOPES = ["whatsapp_business_messaging", "whatsapp_business_management"] as const;

export interface TokenCheck {
  ok: boolean;
  code: number | null;
  subcode: number | null;
  message: string;
  type: string | null;
  appMatches: boolean | null;
  scopesChecked: boolean;
  missingScopes: string[];
}

const EMPTY: TokenCheck = { ok: false, code: null, subcode: null, message: "No Meta access token is configured.", type: null, appMatches: null, scopesChecked: false, missingScopes: [] };

function scrub(value: unknown, secrets: string[]): string {
  return redactSecrets(String(value || ""), secrets)
    .replace(/input_token=[^&\s]+/gi, "input_token=[redacted]")
    .replace(/access_token=[^&\s]+/gi, "access_token=[redacted]");
}

/** Local problems only. Does not call Meta and does not include the token. */
export function tokenShapeProblem(token: string): string | null {
  if (!token) return "META_ACCESS_TOKEN is empty.";
  if (/^bearer\s/i.test(token)) return "META_ACCESS_TOKEN includes the word Bearer. Paste only the token.";
  if (/\s/.test(token) || /^["'].*["']$/.test(token)) return "META_ACCESS_TOKEN contains spaces or quotes.";
  if (token.length < 40) return "META_ACCESS_TOKEN is too short to be a Meta token.";
  return null;
}

function graphError(e: any, secrets: string[]): { code: number | null; subcode: number | null; message: string } {
  const er = e?.response?.data?.error;
  return {
    code: er?.code != null ? Number(er.code) : null,
    subcode: er?.error_subcode != null ? Number(er.error_subcode) : null,
    message: scrub(er?.error_user_msg || er?.message || "Meta rejected the access token.", secrets),
  };
}

/**
 * Checks one token with Meta. Prefer debug_token (app credential) so a WABA rate limit (#80008)
 * is not mistaken for an invalid System User token. Never returns the token.
 */
export async function inspectAccessToken(input: {
  token: string;
  appId: string;
  appSecret: string;
  phoneNumberId: string;
  graphApiVersion: string;
}): Promise<TokenCheck> {
  const token = String(input.token || "").trim();
  const shape = tokenShapeProblem(token);
  if (shape) return { ...EMPTY, message: shape };
  const secrets = [token, input.appSecret];
  const base = `https://graph.facebook.com/${input.graphApiVersion || "v26.0"}`;

  const secretUsable = /^[0-9a-f]{32}$/i.test(input.appSecret) && /^\d{8,20}$/.test(input.appId);
  let type: string | null = null;
  let appMatches: boolean | null = null;
  let scopes: string[] = [];
  let scopesChecked = false;
  let debugNote = "";
  let debugValid: boolean | null = null;
  if (secretUsable) {
    try {
      const r = await axios.get(`${base}/debug_token`, {
        params: { input_token: token, access_token: `${input.appId}|${input.appSecret}` },
        timeout: 20000,
      });
      const d = r.data?.data || {};
      type = d.type ? String(d.type) : null;
      appMatches = d.app_id != null ? String(d.app_id) === input.appId : null;
      scopes = Array.isArray(d.scopes) ? d.scopes.map(String) : [];
      scopesChecked = true;
      debugValid = d.is_valid === true;
      if (d.is_valid === false && d.error) {
        const dbg = graphError({ response: { data: { error: d.error } } }, secrets);
        return { ok: false, code: dbg.code, subcode: dbg.subcode, message: dbg.message + debugNote, type, appMatches, scopesChecked, missingScopes: WHATSAPP_TOKEN_SCOPES.filter((s) => !scopes.includes(s)) };
      }
    } catch (e) {
      const dbg = graphError(e, secrets);
      if (/did not match the Viewing App/i.test(dbg.message)) {
        appMatches = false;
        debugNote = " " + dbg.message;
      } else {
        debugNote = " The App ID and App secret could not inspect this token, so its app and permissions were not confirmed. " + dbg.message;
      }
    }
  } else if (input.appSecret || input.appId) {
    debugNote = " META_APP_SECRET is not a 32-character hex App secret, so this token's app and permissions could not be checked.";
  }

  const missingScopes = scopesChecked ? WHATSAPP_TOKEN_SCOPES.filter((s) => !scopes.includes(s)) : [];
  if (appMatches === false) {
    return { ok: false, code: null, subcode: null, message: "This token belongs to a different Meta app than META_APP_ID." + debugNote, type, appMatches, scopesChecked, missingScopes };
  }
  if (scopesChecked && missingScopes.length) {
    return { ok: false, code: null, subcode: null, message: "This token is missing Meta permission(s): " + missingScopes.join(", ") + ". A System User token needs whatsapp_business_messaging and whatsapp_business_management. An Embedded Signup business token is issued separately and is not replaced by a System User token.", type, appMatches, scopesChecked, missingScopes };
  }

  // debug_token already proves a System User token — skip the phone Graph call so #80008
  // rate limits are not spent (and are not reported as "credentials invalid") on every restart.
  if (debugValid === true && scopesChecked && missingScopes.length === 0 && appMatches !== false) {
    return {
      ok: true,
      code: null,
      subcode: null,
      message: "Meta accepted this access token." + (type ? " Token type: " + type + "." : "") + " Required WhatsApp permissions are present.",
      type,
      appMatches,
      scopesChecked,
      missingScopes,
    };
  }

  const userUrl = input.phoneNumberId ? `${base}/${input.phoneNumberId}` : `${base}/me`;
  try {
    await axios.get(userUrl, { headers: { Authorization: `Bearer ${token}` }, params: { fields: "id" }, timeout: 20000 });
  } catch (e) {
    const user = graphError(e, secrets);
    // Rate limit is temporary — do not mark the token as rejected when debug already said valid,
    // or when the only failure is #80008 (too many WABA calls).
    if (user.code === 80008) {
      if (debugValid === true) {
        return {
          ok: true,
          code: 80008,
          subcode: null,
          message: "Meta accepted this access token, but the WhatsApp Business account is rate-limited (#80008). Wait before Graph calls; do not spam OTP or status refresh.",
          type,
          appMatches,
          scopesChecked,
          missingScopes,
        };
      }
      return {
        ok: false,
        code: 80008,
        subcode: null,
        message: "WhatsApp Business account rate limit (#80008). Wait about an hour, stop retries, then re-check the token. This is not proof the token is expired.",
        type,
        appMatches,
        scopesChecked,
        missingScopes,
      };
    }
    const expired = user.code === 190 && user.subcode === 463;
    const message = expired
      ? user.message + " (Meta error 190, subcode 463). The session has expired. A System User token is only for direct Cloud API access to your own WhatsApp account. The coexistence business token comes only from the Embedded Signup code exchange. One does not replace the other." + debugNote
      : user.message + (user.code ? ` (Meta error ${user.code}${user.subcode ? ", subcode " + user.subcode : ""})` : "") + debugNote;
    return { ok: false, code: user.code, subcode: user.subcode, message, type, appMatches, scopesChecked, missingScopes };
  }
  return { ok: true, code: null, subcode: null, message: "Meta accepted this access token." + (type ? " Token type: " + type + "." : "") + (scopesChecked ? " Required WhatsApp permissions are present." : debugNote), type, appMatches, scopesChecked, missingScopes };
}

/**
 * An expired or rejected META_ACCESS_TOKEN must not replace a valid token saved by coexistence.
 * A token Meta still accepts in .env remains the active token. The stored token is not deleted.
 */
export function chooseActiveToken(input: { env: TokenCheck | null; stored: TokenCheck | null; storedOrigin: string | null }): { use: "env" | "stored" | "none"; reason: string } {
  if (input.env?.ok) return { use: "env", reason: input.env.message };
  if (input.stored?.ok) {
    const kind = input.storedOrigin === "coexistence" ? "coexistence business token" : "stored token";
    const rejected = input.env?.code === 190 || input.env?.subcode === 463;
    return {
      use: "stored",
      reason: rejected
        ? `META_ACCESS_TOKEN was rejected by Meta and was not applied. The saved ${kind} remains in use.`
        : `META_ACCESS_TOKEN is not usable. The saved ${kind} remains in use.`,
    };
  }
  if (input.stored && !input.stored.ok) return { use: "none", reason: input.stored.message };
  if (input.env) return { use: "none", reason: input.env.message };
  return { use: "none", reason: "No Meta access token is configured." };
}
