/** Local checks for the Connect WhatsApp form. These never call Meta and never log the token, OTP, or PIN. */

/** Removes line breaks, spaces, a copied Bearer prefix, and one pair of wrapping quotes. Meta tokens do not contain whitespace. */
export function cleanAccessToken(accessToken: unknown): string {
  let token = String(accessToken ?? "").trim();
  if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) token = token.slice(1, -1).trim();
  token = token.replace(/^bearer\s+/i, "");
  return token.replace(/\s+/g, "");
}

export function credentialProblem(wabaId: unknown, accessToken: unknown): string | null {
  const id = String(wabaId ?? "").trim();
  const token = cleanAccessToken(accessToken);
  if (!id || !token) return "WABA ID and access token are required.";
  if (!/^\d{10,20}$/.test(id)) {
    return "WABA ID must be the numeric WhatsApp Business Account ID from Meta Business settings (about 15 digits), not the phone number.";
  }
  if (/["']/.test(token)) return "The access token contains quotes. Paste the token only.";
  if (token.length < 20) return "That access token is too short to be a Meta token.";
  return null;
}

const OTP_WAIT_CODES = new Set([136024, 133015, 80007, 4, 17, 613]);

/** True when Meta refused another verification code and told the caller to wait. */
export function otpWaitRequested(code: unknown, message: unknown): boolean {
  const n = Number(code);
  const text = String(message || "");
  if (OTP_WAIT_CODES.has(n)) return true;
  return /temporarily unavailable|wait for \d+\s*hour|too many (?:verification|request)/i.test(text);
}

/** How long to hold the next request_code call. Defaults to one hour, which is Meta's stated wait. */
export function otpWaitUntil(message: unknown, now = Date.now()): string {
  const hours = /wait for (\d+)\s*hour/i.exec(String(message || ""));
  const span = (hours ? Math.min(24, Math.max(1, Number(hours[1]))) : 1) * 60 * 60 * 1000;
  return new Date(now + span).toISOString();
}

export function pinProblem(pin: unknown): string | null {
  if (!/^\d{6}$/.test(String(pin ?? "").trim())) {
    return "The PIN must be exactly 6 digits. This is the Cloud API two-step verification PIN you choose. Entering it does not connect the number.";
  }
  return null;
}

export function otpCodeProblem(code: unknown): string | null {
  if (!/^\d{6}$/.test(String(code ?? "").trim())) {
    return "Enter the 6-digit OTP from the SMS or voice call. Entering it does not verify the number until Meta accepts it.";
  }
  return null;
}
