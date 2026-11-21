/**
 * Checks your REAL Meta credentials against the live Graph API. Sends no messages.
 * Run:  npm run check:meta
 * Prints names/IDs and PASS/FAIL only — the access token and app secret are never printed.
 */
import dotenv from "dotenv";
import { validateMetaConfig } from "../src/utils/metaConfig";
import { inspectAccessToken } from "../src/utils/metaAuth";
dotenv.config();

const env = (n: string) => (process.env[n] || "").trim();
const required = ["META_WABA_ID", "META_PHONE_NUMBER_ID", "META_ACCESS_TOKEN", "META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN", "PUBLIC_BASE_URL"];
const out = (ok: boolean, msg: string) => console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`);

async function main() {
  let bad = false;
  if (env("WHATSAPP_PROVIDER") !== "meta") { out(false, "WHATSAPP_PROVIDER is not 'meta'"); bad = true; }
  for (const n of required) { const ok = !!env(n); out(ok, `${n} is ${ok ? "set" : "MISSING"}`); if (!ok) bad = true; }
  const base = env("PUBLIC_BASE_URL");
  if (base && !base.startsWith("https://")) { out(false, "PUBLIC_BASE_URL must start with https:// (Meta rejects http webhooks)"); bad = true; }
  const issues = validateMetaConfig({
    wabaId: env("META_WABA_ID"), phoneNumberId: env("META_PHONE_NUMBER_ID"), accessToken: env("META_ACCESS_TOKEN"), appSecret: env("META_APP_SECRET"),
    webhookVerifyToken: env("META_WEBHOOK_VERIFY_TOKEN"), graphApiVersion: env("META_GRAPH_API_VERSION") || "v26.0", publicBaseUrl: env("PUBLIC_BASE_URL").replace(/\/+$/, ""),
  });
  for (const i of issues) { out(i.level !== "error", `${i.field}: ${i.message}`); if (i.level === "error") bad = true; }
  if (!env("META_ACCESS_TOKEN")) { console.log("\nNo access token is set, so Meta was not called."); process.exit(1); }

  const axios = require("axios");
  const version = env("META_GRAPH_API_VERSION") || "v26.0";
  const g = axios.create({ baseURL: `https://graph.facebook.com/${version}`, headers: { Authorization: `Bearer ${env("META_ACCESS_TOKEN")}` }, timeout: 20000 });
  const why = (e: any) => {
    const er = e?.response?.data?.error;
    const text = er?.message || "Meta rejected the request";
    return text.replace(/\bEAA[A-Za-z0-9]{20,}\b/g, "[redacted]");
  };
  const verdict = await inspectAccessToken({
    token: env("META_ACCESS_TOKEN"),
    appId: env("META_APP_ID"),
    appSecret: env("META_APP_SECRET"),
    phoneNumberId: env("META_PHONE_NUMBER_ID"),
    graphApiVersion: version,
  });
  out(verdict.ok, verdict.message);
  if (!verdict.ok) bad = true;
  else {
  try {
    const r = await g.get(`/${env("META_PHONE_NUMBER_ID")}`, { params: { fields: "display_phone_number,verified_name,quality_rating,code_verification_status" } });
    out(true, `Token + Phone Number ID accepted by Meta: ${r.data.display_phone_number} (${r.data.verified_name}), quality ${r.data.quality_rating || "n/a"}`);
  } catch (e) { out(false, "Phone Number ID / token rejected: " + why(e)); bad = true; }

  try {
    const r = await g.get(`/${env("META_WABA_ID")}/subscribed_apps`);
    const n = (r.data?.data || []).length;
    out(n > 0, n > 0 ? `WhatsApp Business Account is subscribed to ${n} app(s) for webhooks` : "WABA has NO subscribed app — incoming messages will not be sent to you (see setup guide, step 6)");
    if (!n) bad = true;
  } catch (e) { out(false, "Could not read WABA subscriptions (wrong META_WABA_ID or missing whatsapp_business_management permission): " + why(e)); bad = true; }

  try {
    const c = await g.get(`/${env("META_PHONE_NUMBER_ID")}`, { params: { fields: "is_on_biz_app,platform_type" } });
    const onApp = c.data?.is_on_biz_app === true;
    const platform = String(c.data?.platform_type || "unknown");
    if (onApp && platform.toUpperCase() === "CLOUD_API") {
      console.log("NOTE  Coexistence is active (is_on_biz_app=true, platform_type=CLOUD_API). Do not register or deregister this number.");
    } else if (onApp) {
      console.log(`NOTE  Number is on the WhatsApp Business app but platform_type=${platform}. Coexistence is NOT active. Do not use Phone number + OTP — that registration disconnects the mobile app. Embedded Signup with featureType whatsapp_business_app_onboarding is required.`);
    } else if (c.data?.is_on_biz_app === false) {
      console.log("NOTE  Meta reports this number is not on the WhatsApp Business app (Cloud API only).");
    } else {
      console.log("NOTE  Meta did not return is_on_biz_app, so coexistence could not be confirmed. No register or deregister call was made.");
    }
  } catch (e) { console.log("NOTE  Could not read coexistence fields: " + why(e)); }
  }

  console.log(`\nCallback URL to enter in Meta: ${base || "(PUBLIC_BASE_URL is not set)"}/api/webhook/whatsapp`);
  console.log("Verify token: the value of META_WEBHOOK_VERIFY_TOKEN in your .env");
  console.log("No OTP was requested and the phone number was not registered.");
  process.exit(bad ? 1 : 0);
}
main();
