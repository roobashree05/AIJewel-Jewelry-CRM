/**
 * Decides whether the CRM may call Meta's phone-number register API.
 * Registering a number that is still on the WhatsApp Business app disconnects that app.
 * This module never calls Meta. It only classifies a status Meta already returned.
 */
export interface PhoneOnboardingState {
  /** true / false when Meta returned is_on_biz_app; null when the field was missing. */
  isOnBizApp: boolean | null;
  platformType: string | null;
  /** VERIFIED when Meta already accepted an OTP. Omitted when the caller did not read it. */
  codeVerification?: string | null;
}

export type RegistrationAction = "register" | "adopt" | "refuse";

export function registrationDecision(state: PhoneOnboardingState): { action: RegistrationAction; message: string } {
  const platform = (state.platformType || "").toUpperCase();
  if (state.isOnBizApp === true && platform === "CLOUD_API") {
    return {
      action: "adopt",
      message:
        "This number is already on the WhatsApp Business app and Cloud API. Registration was skipped so the mobile app stays connected.",
    };
  }
  if (state.isOnBizApp === true) {
    return {
      action: "refuse",
      message:
        "This number is still active on the WhatsApp Business app and is not on Cloud API yet. Registering it here would disconnect the mobile app. Coexistence requires Meta Embedded Signup with featureType whatsapp_business_app_onboarding. Nothing was registered, deregistered, migrated, or deleted.",
    };
  }
  if (state.isOnBizApp === false) {
    return {
      action: "register",
      message: "Meta reports this number is not on the WhatsApp Business app, so Cloud API registration can continue.",
    };
  }
  // Field missing. The route still requires confirmCloudOnlyRegistration before any register call.
  return {
    action: "register",
    message:
      "Meta did not return is_on_biz_app. Cloud API registration is allowed only if you confirmed this number is not one you need to keep on the WhatsApp Business app.",
  };
}

/** Session event Meta sends only for WhatsApp Business app coexistence. Standard Embedded Signup uses a different event. */
export const COEXISTENCE_FINISH_EVENT = "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING";
export const COEXISTENCE_FEATURE = "whatsapp_business_app_onboarding";

export function redactSecrets(message: string, secrets: string[] = []): string {
  let out = String(message || "");
  for (const secret of secrets) {
    if (secret && secret.length >= 8) out = out.split(secret).join("[redacted]");
  }
  return out
    .replace(/((?:client_secret|access_token|code)=)[^&\s]+/gi, "$1[redacted]")
    .replace(/\bEAA[A-Za-z0-9]{20,}\b/g, "[redacted]");
}

const SETUP_STEPS: Record<string, string> = {
  META_APP_ID: "Meta App Dashboard (developers.facebook.com) > your app > App settings > Basic > copy the App ID into META_APP_ID in the backend .env, then restart the backend.",
  META_APP_SECRET: "Meta App Dashboard > App settings > Basic > Show > App secret. Put it in META_APP_SECRET. The CRM never displays this value.",
  META_EMBEDDED_SIGNUP_CONFIG_ID: "Meta App Dashboard > Facebook Login for Business > Configurations > open the WhatsApp Embedded Signup configuration > copy its Configuration ID into META_EMBEDDED_SIGNUP_CONFIG_ID. The launch uses featureType whatsapp_business_app_onboarding. Creating a configuration does not mean Meta has approved coexistence.",
  META_GRAPH_API_VERSION: "Set META_GRAPH_API_VERSION=v26.0 in the backend .env and restart the backend.",
};

/** Dashboard steps for settings that are actually missing. Does not claim Meta has approved the app. */
export function coexistenceSetupSteps(missing: string[]): string[] {
  return missing.map((name) => SETUP_STEPS[name] || name);
}

export function coexistenceSetupMissing(input: { appId: string; configId: string; appSecret: string; graphApiVersion: string }): string[] {
  const missing: string[] = [];
  if (!/^\d{8,20}$/.test(input.appId)) missing.push("META_APP_ID");
  if (!/^\d{8,20}$/.test(input.configId)) missing.push("META_EMBEDDED_SIGNUP_CONFIG_ID");
  if (!input.appSecret) missing.push("META_APP_SECRET");
  if (!/^v\d+\.\d+$/.test(input.graphApiVersion)) missing.push("META_GRAPH_API_VERSION");
  return missing;
}

/**
 * Accurate eligibility notes for the CRM. Does not invent a Configuration ID and does not claim
 * Meta Tech Provider / Business Verification approval. Official Meta docs require Solution Partner
 * or Tech Provider for WhatsApp Business app onboarding (coexistence Embedded Signup).
 */
export function coexistenceEligibility(input: {
  launchReady: boolean;
  numberAdopted: boolean | null;
  appDomainsConfigured: boolean | null;
  websiteConfigured: boolean | null;
  historySyncSeen: boolean;
  contactsSyncSeen: boolean;
  messageEchoSeen: boolean;
  partnerEnabled: boolean;
  partnerConfigured: boolean;
}): {
  numberOnBizAppAndCloud: boolean | null;
  embeddedSignupLaunchReady: boolean;
  techProviderOrSolutionPartnerRequiredByDocs: true;
  businessVerificationNeededForIndependentTechProvider: true;
  businessVerificationNotSubmitted: true;
  historySyncProven: boolean;
  contactsSyncProven: boolean;
  businessAppEchoProven: boolean;
  fullyComplete: false | true;
  incompleteReasons: string[];
  solutionPartnerAlternative: {
    available: true;
    enabled: boolean;
    configured: boolean;
    message: string;
  };
} {
  const incomplete: string[] = [];
  if (!input.launchReady) incomplete.push("META_EMBEDDED_SIGNUP_CONFIG_ID is empty. Create a WhatsApp Embedded Signup configuration (not General Login) and paste its Configuration ID. Do not invent one.");
  if (input.appDomainsConfigured === false) incomplete.push("Meta App Domains is empty. Set it to the CRM hostname only.");
  if (input.websiteConfigured === false) incomplete.push("Meta Website URL is empty. Set it to the public CRM HTTPS origin.");
  if (input.numberAdopted === false) incomplete.push("Meta does not yet report this number as both on the WhatsApp Business app and Cloud API.");
  if (input.numberAdopted !== true) {
    /* leave as-is when null — Graph could not be read */
  }
  if (!input.historySyncSeen) incomplete.push("No coexistence history webhook has been received yet, so chat-history sync is not proven.");
  if (!input.contactsSyncSeen) incomplete.push("No smb_app_state_sync webhook has been received yet, so Business-app contact sync is not proven.");
  if (!input.messageEchoSeen) incomplete.push("No smb_message_echoes webhook has been received yet, so Business-app outbound mirroring is not proven.");
  incomplete.push("Independent Tech Provider or Solution Partner approval is required by Meta docs for Embedded Signup coexistence. This CRM cannot confirm that approval, and Business Verification was not submitted.");
  if (!input.partnerConfigured) {
    incomplete.push("Solution Partner alternative is available but not configured. Partner App ID / config stay empty until you approve a provider. No assets are transferred automatically.");
  }

  // Never claim full Coexistence product completion without proven sync AND a configured partner
  // or independent Tech Provider path. Cloud+biz-app flags alone are not enough.
  const fullyComplete = false;

  return {
    numberOnBizAppAndCloud: input.numberAdopted,
    embeddedSignupLaunchReady: input.launchReady,
    techProviderOrSolutionPartnerRequiredByDocs: true,
    businessVerificationNeededForIndependentTechProvider: true,
    businessVerificationNotSubmitted: true,
    historySyncProven: input.historySyncSeen,
    contactsSyncProven: input.contactsSyncSeen,
    businessAppEchoProven: input.messageEchoSeen,
    fullyComplete,
    incompleteReasons: incomplete,
    solutionPartnerAlternative: {
      available: true,
      enabled: input.partnerEnabled,
      configured: input.partnerConfigured,
      message: input.partnerConfigured
        ? "Solution Partner details are saved but assets are not transferred until you explicitly approve a partner connection."
        : "If you will not complete Business Verification / Tech Provider now, a Meta Solution Partner can host Embedded Signup coexistence. Provide Partner App ID and Embedded Signup configuration ID only when you approve that path. The current Cloud number stays unchanged until then.",
    },
  };
}

/** Accepts only the coexistence finish event. Does not accept a normal Embedded Signup finish. */
export function validateCoexistenceCode(body: any):
  | { ok: true; code: string; wabaId: string; phoneNumberId: string | null }
  | { ok: false; error: string } {
  const event = String(body?.event || "");
  if (event !== COEXISTENCE_FINISH_EVENT) {
    return { ok: false, error: "Only the WhatsApp Business App coexistence finish event is accepted. Standard signup was ignored, and no phone number was added, registered, or migrated." };
  }
  const code = String(body?.code || "").trim();
  if (!code || /\s/.test(code) || code.length < 20 || code.length > 2048) {
    return { ok: false, error: "Meta did not return a usable authorization code. Nothing was changed." };
  }
  const wabaId = String(body?.wabaId || "").replace(/\D/g, "");
  if (!/^\d{10,20}$/.test(wabaId)) {
    return { ok: false, error: "Meta did not return a WhatsApp Business Account ID for coexistence. Nothing was changed." };
  }
  const phone = body?.phoneNumberId ? String(body.phoneNumberId).replace(/\D/g, "") : "";
  if (phone && !/^\d{10,20}$/.test(phone)) {
    return { ok: false, error: "The phone number ID from Meta was not valid. Nothing was changed." };
  }
  return { ok: true, code, wabaId, phoneNumberId: phone || null };
}

/** Reads a business token from Meta's token response. A page, error string, or raw body is not a token. */
export function readBusinessToken(data: unknown): string | null {
  const usable = (value: string) => {
    const token = value.trim();
    return token.length >= 20 && token.length <= 4096 && !/\s/.test(token) ? token : "";
  };
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return usable(String((data as { access_token?: unknown }).access_token || "")) || null;
  }
  if (typeof data !== "string") return null;
  const text = data.trim();
  if (!text || text.startsWith("<")) return null;
  if (text.startsWith("{") || text.startsWith("[")) {
    try { return readBusinessToken(JSON.parse(text)); } catch { return null; }
  }
  try {
    return usable(new URLSearchParams(text).get("access_token") || "") || null;
  } catch {
    return null;
  }
}

export interface ListedCoexistenceNumber {
  id: string;
  display: string | null;
  verifiedName: string | null;
  isOnBizApp: boolean | null;
  platformType: string | null;
}

/** Picks a number only when Meta already reports coexistence. Never picks a number that would need registration. */
export function chooseCoexistenceNumber(numbers: ListedCoexistenceNumber[], preferredId: string | null):
  | { ok: true; id: string }
  | { ok: false; error: string } {
  const summary = numbers.map((n) => `${n.display || n.id}: is_on_biz_app=${n.isOnBizApp === true ? "true" : n.isOnBizApp === false ? "false" : "missing"}, platform_type=${n.platformType || "missing"}`).join("; ");
  const ready = (n: ListedCoexistenceNumber) => registrationDecision(n).action === "adopt";
  if (preferredId) {
    const found = numbers.find((n) => n.id === preferredId);
    if (!found) return { ok: false, error: "That phone number ID is not on this WhatsApp Business Account. Nothing was registered. " + (summary || "Meta returned no phone numbers.") };
    if (!ready(found)) return { ok: false, error: "Coexistence is not verified for this number, so it was not connected. " + summary };
    return { ok: true, id: found.id };
  }
  const matches = numbers.filter(ready);
  if (matches.length === 1) return { ok: true, id: matches[0].id };
  if (matches.length === 0) return { ok: false, error: "Meta did not report any number as both on the WhatsApp Business app and Cloud API. Nothing was registered or migrated. " + (summary || "Meta returned no phone numbers.") };
  return { ok: false, error: "More than one number is in coexistence. Nothing was changed. Retry is not possible from here until Meta returns a single phone number ID. " + summary };
}

/** Cloud-API-only registration logs the number out of the WhatsApp mobile app. Require an explicit confirmation first. */
export function cloudOnlyConfirmationMissing(flag: unknown): string | null {
  if (flag === true) return null;
  return (
    "OTP was not requested and the number was not registered. Cloud API registration disconnects the WhatsApp Business mobile app. " +
    "Leave that confirmation off and use Embedded Signup coexistence (featureType whatsapp_business_app_onboarding) to keep the same number on the mobile app. " +
    "Nothing was added, registered, deregistered, migrated, or deleted."
  );
}
