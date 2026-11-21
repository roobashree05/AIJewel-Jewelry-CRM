/**
 * Checks Meta settings for the mistakes that most often break WhatsApp Cloud API setups.
 * Returns plain-language issues. It NEVER includes the value of a secret in any message.
 */
export interface MetaCheckInput {
  wabaId: string;
  phoneNumberId: string;
  accessToken: string;
  appSecret: string;
  webhookVerifyToken: string;
  graphApiVersion: string;
  publicBaseUrl: string;
  /** Checked only when the caller includes them. Omitted fields are left to the coexistence setup check. */
  appId?: string;
  embeddedSignupConfigId?: string;
}
export interface MetaIssue { level: "error" | "warning"; field: string; message: string }

/** Newest Graph API version at the time of writing (Meta changelog: v26.0, 29 Jul 2026). */
export const CURRENT_GRAPH_VERSION_MAJOR = 26;

const PLACEHOLDER_VERIFY = /^(change[-_ ]?me|your[-_ ]|example|test|verify[-_ ]?me|token|secret|password|12345)/i;

export function validateMetaConfig(c: MetaCheckInput): MetaIssue[] {
  const out: MetaIssue[] = [];
  const err = (field: string, message: string) => out.push({ level: "error", field, message });
  const warn = (field: string, message: string) => out.push({ level: "warning", field, message });

  // IDs are long numbers. A phone number, a name or a pasted label means the wrong value was copied.
  if (!c.wabaId) err("META_WABA_ID", "Not set. Copy the WhatsApp Business Account ID from Meta > WhatsApp > API Setup.");
  else if (!/^\d{10,20}$/.test(c.wabaId)) err("META_WABA_ID", "Must be digits only (about 15-17 digits). Did you paste the Phone Number ID or a label instead?");

  if (!c.phoneNumberId) err("META_PHONE_NUMBER_ID", "Not set. Use the Phone Number ID (a long number), not the phone number itself.");
  else if (!/^\d{10,20}$/.test(c.phoneNumberId)) err("META_PHONE_NUMBER_ID", "Must be digits only (about 15-17 digits). A normal phone number such as +91... is the wrong value.");
  if (c.wabaId && c.phoneNumberId && c.wabaId === c.phoneNumberId) err("META_PHONE_NUMBER_ID", "Same as META_WABA_ID. These are two different IDs in Meta.");

  if (!c.accessToken) err("META_ACCESS_TOKEN", "Not set. Direct Cloud API calls need a token Meta still accepts. A 24-hour Graph API Explorer token stops working after a day. A System User token is only for that direct access and is not the Embedded Signup business token.");
  else {
    if (/^bearer\s/i.test(c.accessToken)) err("META_ACCESS_TOKEN", "Remove the word \"Bearer\"; paste only the token itself.");
    if (/\s/.test(c.accessToken) || /^["'].*["']$/.test(c.accessToken)) err("META_ACCESS_TOKEN", "Contains spaces or quotes. Paste the token with no quotes or line breaks.");
    if (c.accessToken.length < 40) warn("META_ACCESS_TOKEN", "Looks too short for a Meta access token. Re-copy it completely.");
  }

  if (!c.appSecret) err("META_APP_SECRET", "Not set. Without it every incoming webhook is rejected and Embedded Signup cannot exchange an authorization code. App Dashboard > App settings > Basic > App secret.");
  else if (!/^[0-9a-f]{32}$/i.test(c.appSecret)) err("META_APP_SECRET", "This is not a 32-character hex App secret. In Meta App Dashboard open App settings > Basic > Show > App secret, and replace the value in the backend .env. The current value is not shown. Do not paste the App ID or an access token here.");

  if (c.appId !== undefined) {
    if (!c.appId) err("META_APP_ID", "Not set. Meta App Dashboard > App settings > Basic > copy the App ID.");
    else if (!/^\d{8,20}$/.test(c.appId)) err("META_APP_ID", "Must be digits only. Copy the App ID from App settings > Basic, not the App secret or an access token.");
  }
  if (c.embeddedSignupConfigId !== undefined) {
    if (!c.embeddedSignupConfigId) err("META_EMBEDDED_SIGNUP_CONFIG_ID", "Not set. Meta App Dashboard > Facebook Login for Business > Configurations > copy the WhatsApp Embedded Signup configuration ID. The launch uses featureType whatsapp_business_app_onboarding.");
    else if (!/^\d{8,20}$/.test(c.embeddedSignupConfigId)) err("META_EMBEDDED_SIGNUP_CONFIG_ID", "Must be digits only. Copy the Embedded Signup configuration ID, not the App ID or an access token.");
  }

  if (!c.webhookVerifyToken) err("META_WEBHOOK_VERIFY_TOKEN", "Not set. Choose a long random string and enter the same text in Meta > WhatsApp > Configuration.");
  else {
    if (c.webhookVerifyToken.length < 16) warn("META_WEBHOOK_VERIFY_TOKEN", "Short. Use at least 16 random characters.");
    if (PLACEHOLDER_VERIFY.test(c.webhookVerifyToken)) warn("META_WEBHOOK_VERIFY_TOKEN", "Looks like a placeholder or guessable value. Replace it with a random string.");
  }

  const m = /^v(\d+)\.(\d+)$/.exec(c.graphApiVersion);
  if (!m) err("META_GRAPH_API_VERSION", "Must look like v26.0.");
  else if (Number(m[1]) < CURRENT_GRAPH_VERSION_MAJOR - 2) {
    warn("META_GRAPH_API_VERSION", `${c.graphApiVersion} is old (current is v${CURRENT_GRAPH_VERSION_MAJOR}.0). Meta keeps each version for about two years and then silently serves an older one. Set v${CURRENT_GRAPH_VERSION_MAJOR}.0 and re-test.`);
  }

  if (!c.publicBaseUrl) err("PUBLIC_BASE_URL", "Not set. Meta needs a public HTTPS address for the webhook (your server or a tunnel such as ngrok).");
  else {
    let u: URL | null = null;
    try { u = new URL(c.publicBaseUrl); } catch { /* handled below */ }
    if (!u) err("PUBLIC_BASE_URL", "Not a valid URL. Example: https://crm-api.yourdomain.com");
    else {
      if (u.protocol !== "https:") err("PUBLIC_BASE_URL", "Must start with https://. Meta only calls HTTPS webhook URLs.");
      if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(u.hostname) || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname)) {
        err("PUBLIC_BASE_URL", "This is a private/localhost address. Meta cannot reach it; use a public HTTPS URL or a tunnel.");
      }
      if (u.hostname === "your-public-domain.example.com" || u.hostname === "your-public-https-address" || !u.hostname.includes(".")) {
        err("PUBLIC_BASE_URL", "This is still a placeholder address. Replace it with the real public HTTPS origin of this backend, with no path. Meta cannot call it, so incoming WhatsApp replies stay off.");
      }
      if (u.pathname !== "/" && u.pathname !== "") warn("PUBLIC_BASE_URL", "Should be the bare address with no path. The app adds /api/webhook/whatsapp itself.");
    }
  }
  return out;
}
