/**
 * Turns Meta's numeric error codes into a message a CRM user can act on.
 * Falls back to Meta's own text for anything not listed. Never includes tokens or secrets.
 */
function otpWaitMessage(code: number, fallback: string): boolean {
  return code === 136024 || /temporarily unavailable|wait for \d+\s*hour/i.test(fallback);
}
const HINTS: Record<number, string> = {
  190: "The Meta access token is invalid or expired. For direct Cloud API access to your own WhatsApp account, create a System User token in Meta Business Settings and put only that token in META_ACCESS_TOKEN. A System User token does not replace the business token returned by Embedded Signup.",
  10: "The access token was denied by Meta (code 10). Use a System User token that includes whatsapp_business_messaging and whatsapp_business_management, with this WABA assigned to that system user.",
  200: "Meta permission error (code 200). Common causes: the pasted token is a short-lived Explorer/user token, the System User lacks whatsapp_business_messaging, or this WABA is not assigned to that System User. Prefer META_ACCESS_TOKEN in .env — do not overwrite a working env token from the CRM form.",
  100: "Meta rejected the request as invalid (check META_PHONE_NUMBER_ID and the customer's number).",
  131030: "This number is not on your Meta test recipient list. Add it under WhatsApp > API Setup, or move the app to production.",
  131047: "More than 24 hours since this customer last messaged you, so WhatsApp only allows an approved template message now.",
  131026: "WhatsApp could not deliver this message (the number may not be on WhatsApp, or the customer has not accepted the latest terms).",
  131021: "The recipient number is the same as the sender number.",
  131048: "Meta blocked this message because of spam-rate limits on your number.",
  131056: "Too many messages to this customer in a short time. Wait a moment and try again.",
  130429: "WhatsApp rate limit reached. Wait a moment and try again.",
  133005: "Meta rejected the 6-digit PIN. It does not match the two-step verification PIN for this number. The number was not registered.",
  133006: "Meta says this phone number must be verified again before it can be registered. Nothing else was changed.",
  133008: "Too many PIN attempts. Wait and try again. The number was not registered.",
  133009: "PIN attempts were too fast. Wait and try again. The number was not registered.",
  133010: "The sending phone number is not registered on the Cloud API yet.",
  133015: "Meta asked to wait before another registration or verification attempt. Nothing else was changed.",
};

export function friendlyMetaError(code: unknown, fallback: string, subcode?: unknown): string {
  const n = Number(code);
  const sub = Number(subcode);
  if (otpWaitMessage(n, fallback)) return `${fallback} No new OTP was sent. Further Send OTP attempts are blocked until Meta's wait ends.`;
  if (n === 190 && sub === 463) {
    return `${fallback} (Meta error 190, subcode 463). The session has expired. A System User token is only for direct Cloud API access to your own WhatsApp account. The coexistence business token is issued only by the Embedded Signup code exchange. They are not interchangeable.`;
  }
  const hint = Number.isFinite(n) ? HINTS[n] : undefined;
  if (!hint) return fallback;
  return `${hint} (Meta error ${n}${Number.isFinite(sub) && sub > 0 ? `, subcode ${sub}` : ""})`;
}
