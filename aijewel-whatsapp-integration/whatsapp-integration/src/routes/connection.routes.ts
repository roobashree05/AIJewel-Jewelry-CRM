import { Router } from "express";
import axios from "axios";
import { config, graphBaseUrl, webhookUrl } from "../config";
import { Repo } from "../db/repo";
import { qrSession } from "../providers/BaileysWhatsAppProvider";
import { activeMode, setMode, WaMode, persistAccessToken } from "../connection/state";
import { validateMetaConfig } from "../utils/metaConfig";
import { friendlyMetaError } from "../utils/metaErrors";
import { validateRegistrationPhone } from "../utils/phone";
import { cleanAccessToken, credentialProblem, otpCodeProblem, otpWaitRequested, otpWaitUntil, pinProblem } from "../utils/registration";
import { cloudOnlyConfirmationMissing, registrationDecision, PhoneOnboardingState, coexistenceSetupMissing, coexistenceSetupSteps, validateCoexistenceCode, COEXISTENCE_FEATURE, redactSecrets, coexistenceEligibility } from "../utils/coexistence";
import { completeCoexistenceSignup } from "../services/coexistenceSignup";
import { inspectAccessToken } from "../utils/metaAuth";
import { buildIntegrationReport, ensureWabaAppSubscription, ensureWhatsAppWebhookSubscriptions } from "../services/integrationTasks";

export const connectionRouter = Router();

function graph() {
  return axios.create({
    baseURL: graphBaseUrl(),
    headers: { Authorization: `Bearer ${config.meta.accessToken}` },
    timeout: 20000,
  });
}
function metaErr(e: any): string {
  const er = e?.response?.data?.error;
  const fallback = er?.error_user_msg || er?.message || (e?.response ? "" : e?.message) || "Meta API error";
  const text = friendlyMetaError(er?.code, String(fallback || "Meta API error"), er?.error_subcode);
  return redactSecrets(text, [config.meta.accessToken, config.meta.appSecret]);
}

const otpInflight = new Set<string>();
const OTP_WAIT_UNTIL = "otp_request_wait_until";
const OTP_WAIT_MESSAGE = "otp_request_wait_message";

function activeOtpWait(): { until: string; message: string } | null {
  const until = Repo.getSetting(OTP_WAIT_UNTIL);
  if (!until) return null;
  if (Date.parse(until) <= Date.now()) {
    Repo.setSetting(OTP_WAIT_UNTIL, null);
    Repo.setSetting(OTP_WAIT_MESSAGE, null);
    return null;
  }
  return { until, message: Repo.getSetting(OTP_WAIT_MESSAGE) || "Meta asked to wait before another OTP request." };
}

function rememberOtpWait(detail: string, rawMessage: string): string {
  const until = otpWaitUntil(rawMessage);
  Repo.setSetting(OTP_WAIT_UNTIL, until);
  Repo.setSetting(OTP_WAIT_MESSAGE, detail.slice(0, 500));
  return until;
}
const digits = (v: any) => String(v ?? "").replace(/\D/g, "");

/** Read-only. Never registers, deregisters, migrates, or deletes the number. */
async function readOnboarding(phoneNumberId: string): Promise<PhoneOnboardingState> {
  const info = await graph().get(`/${phoneNumberId}`, { params: { fields: "is_on_biz_app,platform_type,code_verification_status" } });
  const raw = info.data?.is_on_biz_app;
  return {
    isOnBizApp: raw === true ? true : raw === false ? false : null,
    platformType: info.data?.platform_type ? String(info.data.platform_type) : null,
    codeVerification: info.data?.code_verification_status ? String(info.data.code_verification_status) : null,
  };
}

function adoptCloudNumber(id: string) {
  config.meta.phoneNumberId = id;
  config.meta.tokenAuthenticated = true;
  config.meta.tokenMessage = "Meta accepted this access token.";
  Repo.setSetting("meta_phone_number_id", id);
  Repo.setSetting("pending_phone_number_id", null);
  setMode("cloud");
}

let savedPhoneCache: { at: number; id: string; display: string | null; verifiedName: string | null; testNumber: boolean } | null = null;

/** Meta's public test numbers use verified name "Test Number" and a +1 555 display number. */
function isMetaTestNumber(display: string | null, verifiedName: string | null): boolean {
  const name = (verifiedName || "").trim().toLowerCase();
  const digits = (display || "").replace(/\D/g, "");
  return name === "test number" || /^1555\d{7}$/.test(digits);
}

let savedPhoneFailUntil = 0;

async function readSavedPhone(): Promise<{ display: string | null; verifiedName: string | null; testNumber: boolean } | null> {
  if (!config.meta.phoneNumberId || !config.meta.accessToken || config.meta.tokenAuthenticated !== true) return null;
  if (savedPhoneCache && savedPhoneCache.id === config.meta.phoneNumberId && Date.now() - savedPhoneCache.at < 10 * 60 * 1000) return savedPhoneCache;
  if (Date.now() < savedPhoneFailUntil) return savedPhoneCache && savedPhoneCache.id === config.meta.phoneNumberId ? savedPhoneCache : null;
  try {
    const r = await graph().get(`/${config.meta.phoneNumberId}`, { params: { fields: "display_phone_number,verified_name" } });
    const display = r.data?.display_phone_number ? String(r.data.display_phone_number) : null;
    const verifiedName = r.data?.verified_name ? String(r.data.verified_name) : null;
    savedPhoneCache = { at: Date.now(), id: config.meta.phoneNumberId, display, verifiedName, testNumber: isMetaTestNumber(display, verifiedName) };
    savedPhoneFailUntil = 0;
    return savedPhoneCache;
  } catch (e) {
    const code = Number((e as any)?.response?.data?.error?.code);
    // 80008 = WABA rate limit. Back off hard so CRM status polling cannot keep the account blocked.
    savedPhoneFailUntil = Date.now() + (code === 80008 ? 60 * 60 * 1000 : 5 * 60 * 1000);
    console.info("[connection] Could not read the saved phone number display: " + metaErr(e));
    return savedPhoneCache && savedPhoneCache.id === config.meta.phoneNumberId ? savedPhoneCache : null;
  }
}

function cloudInfo(phone?: { display: string | null; verifiedName: string | null; testNumber: boolean } | null) {
  const testNumber = phone?.testNumber === true;
  return {
    hasCredentials: !!(config.meta.wabaId && config.meta.accessToken),
    authenticated: config.meta.tokenAuthenticated === true,
    connected: config.meta.tokenAuthenticated === true && !!config.meta.phoneNumberId && activeMode() === "cloud" && !testNumber,
    authMessage: config.meta.tokenMessage || null,
    tokenSource: config.meta.tokenSource,
    wabaId: config.meta.wabaId || null,
    phoneNumberId: config.meta.phoneNumberId || null,
    displayPhoneNumber: phone?.display || null,
    verifiedName: phone?.verifiedName || null,
    testNumber,
    pendingPhoneNumberId: Repo.getSetting("pending_phone_number_id"),
    callingEnabled: config.calling.enabled,
  };
}

function coexistenceSyncFlags() {
  // Only real webhook-backed evidence. Declined history / empty settings do NOT count as proven.
  return {
    historySyncSeen: Repo.getSetting("coexistence_history_seen") === "true" || !!Repo.getSetting("history_sync_progress"),
    contactsSyncSeen: Repo.getSetting("coexistence_contacts_seen") === "true" || !!Repo.getSetting("smb_contacts_request_id"),
    messageEchoSeen: Repo.getSetting("coexistence_echo_seen") === "true",
  };
}

/** What is (and is not) in place for coexistence launch — never invents a config id or Meta approval. */
function coexistencePublic(domains?: { domains: string[] | null; websiteSet: boolean | null }, numberAdopted: boolean | null = null) {
  const missing = coexistenceSetupMissing({
    appId: config.meta.appId,
    configId: config.meta.embeddedSignupConfigId,
    appSecret: config.meta.appSecret,
    graphApiVersion: config.meta.graphApiVersion,
  });
  const ready = missing.length === 0;
  const warnings: string[] = [];
  if (config.meta.appSecret && !/^[0-9a-f]{32}$/i.test(config.meta.appSecret)) {
    warnings.push("META_APP_SECRET is set, but it is not a 32-character hex App secret. In Meta App Dashboard go to App settings > Basic > App secret, and replace the value in the backend .env. The current value is not shown. Embedded Signup cannot exchange an authorization code until this is corrected.");
  }
  if (!config.security.encryptionKey) {
    warnings.push("APP_ENCRYPTION_KEY is empty. A business token returned by Embedded Signup cannot be stored, so it lasts only until the backend restarts. An expired META_ACCESS_TOKEN is not written over a saved coexistence token, but there is nothing to save until this key is set.");
  }
  const sync = coexistenceSyncFlags();
  const partner = config.meta.solutionPartner;
  const partnerConfigured = /^\d{8,20}$/.test(partner.appId) && /^\d{8,20}$/.test(partner.configId);
  const appDomainsConfigured = !domains ? null : Array.isArray(domains.domains) ? domains.domains.length > 0 : null;
  const websiteConfigured = !domains ? null : domains.websiteSet;
  const eligibility = coexistenceEligibility({
    launchReady: ready,
    numberAdopted,
    appDomainsConfigured,
    websiteConfigured,
    historySyncSeen: sync.historySyncSeen,
    contactsSyncSeen: sync.contactsSyncSeen,
    messageEchoSeen: sync.messageEchoSeen,
    partnerEnabled: partner.enabled === true,
    partnerConfigured,
  });
  if (!ready) {
    warnings.push("Business Verification is not submitted for an independent Tech Provider path. Cloud messaging can continue. Full Embedded Signup coexistence launch still needs a WhatsApp Embedded Signup Configuration ID, and Meta docs require Tech Provider or Solution Partner approval.");
  }
  return {
    ready,
    missing,
    warnings,
    steps: coexistenceSetupSteps(missing),
    featureType: COEXISTENCE_FEATURE,
    appId: ready ? config.meta.appId : null,
    configId: ready ? config.meta.embeddedSignupConfigId : null,
    graphApiVersion: config.meta.graphApiVersion,
    webhookUrl: webhookUrl() || null,
    secretUsable: /^[0-9a-f]{32}$/i.test(config.meta.appSecret),
    recorded: Repo.getSetting("coexistence_verified") === "true",
    recordedAt: Repo.getSetting("coexistence_checked_at"),
    approvalClaimed: false,
    eligibility,
    solutionPartner: {
      enabled: partner.enabled === true,
      configured: partnerConfigured,
      appIdSet: /^\d{8,20}$/.test(partner.appId),
      configIdSet: /^\d{8,20}$/.test(partner.configId),
      // Never return partner secrets or tokens — only whether public ids were provided.
      message: eligibility.solutionPartnerAlternative.message,
    },
  };
}

function inboundInfo() {
  const mode = activeMode();
  const missing: string[] = [];
  if (mode === "mock") {
    missing.push("a real WhatsApp connection (demo mode never receives customer replies)");
  } else if (mode === "qr") {
    if (qrSession.snapshot().status !== "connected") {
      missing.push("a linked phone (scan the QR in Connect WhatsApp)");
      if (config.meta.accessToken && config.meta.phoneNumberId) missing.push("Cloud API replies stay off until the business number is connected in Cloud API mode");
    }
  } else {
    if (!config.meta.phoneNumberId || !config.meta.accessToken) missing.push("Cloud API number + access token");
    if (!config.meta.webhookVerifyToken) missing.push("META_WEBHOOK_VERIFY_TOKEN");
    if (!config.publicBaseUrl) missing.push("PUBLIC_BASE_URL (public HTTPS address for Meta's webhook)");
    if (!config.meta.appSecret && process.env.ALLOW_UNSIGNED_WEBHOOKS !== "true") missing.push("META_APP_SECRET");
  }
  return {
    ready: missing.length === 0,
    missing,
    webhookUrl: webhookUrl() || null,
    webhookVerifiedAt: Repo.getSetting("webhook_verified_at"),
    lastEventAt: Repo.getSetting("webhook_last_event_at"),
  };
}

/** Real connection stage. "connected" is only a finished QR link or a Cloud API number Meta has already accepted. */
function connectionPhase(testNumber = false): "not_configured" | "credentials_invalid" | "awaiting_otp" | "otp_verified" | "registration_pending" | "connected" | "not_linked" | "failed" {
  const mode = activeMode();
  const pending = Repo.getSetting("pending_phone_number_id");
  const otpVerified = !!(pending && Repo.getSetting("otp_verified_" + pending) === "1");
  if (mode === "mock") return "not_configured";
  if (mode === "qr" && qrSession.snapshot().status === "connected") return "connected";
  if (config.meta.accessToken && config.meta.tokenAuthenticated !== true) return "credentials_invalid";
  if (!config.meta.wabaId || !config.meta.accessToken) return mode === "qr" ? "not_linked" : "not_configured";
  if (pending && otpVerified && mode !== "cloud") return "registration_pending";
  if (pending && otpVerified) return "otp_verified";
  if (pending) return "awaiting_otp";
  if (mode === "cloud" && config.meta.tokenAuthenticated === true && !!config.meta.phoneNumberId && !testNumber) return "connected";
  if (testNumber) return "not_linked";
  if (mode === "qr") return "not_linked";
  return "failed";
}

// GET /api/connection/status — never returns the access token
connectionRouter.get("/status", async (_req, res) => {
  const wait = activeOtpWait();
  // App domains use app token (not WABA user token). Portfolio/phone/onboarding skip Graph when token is not accepted.
  const domains = await readAppDomains();
  const portfolio = await readOwnerBusiness();
  const phone = await readSavedPhone();
  let numberAdopted: boolean | null = null;
  // Do not probe onboarding on every CRM poll — only when authenticated and not in rate-limit backoff.
  if (config.meta.phoneNumberId && config.meta.accessToken && config.meta.tokenAuthenticated === true && Date.now() >= savedPhoneFailUntil) {
    try {
      const state = await readOnboarding(config.meta.phoneNumberId);
      numberAdopted = registrationDecision(state).action === "adopt";
    } catch {
      numberAdopted = null;
    }
  }
  res.json({
    mode: activeMode(),
    phase: connectionPhase(phone?.testNumber === true),
    qr: qrSession.snapshot(),
    qrHasSession: qrSession.hasSavedSession(),
    cloud: cloudInfo(phone),
    inbound: inboundInfo(),
    coexistence: {
      ...coexistencePublic(domains, numberAdopted),
      appDomains: domains.domains,
      websiteUrlSet: domains.websiteSet,
      businessPortfolioId: portfolio.id,
      businessPortfolioName: portfolio.name,
      wabaId: config.meta.wabaId || null,
    },
    otpRetryAt: wait ? wait.until : null,
  });
});

// ── Method 1: Scan QR (linked device) ───────────────────────────────────
connectionRouter.post("/qr/start", async (_req, res) => {
  // Cloud API number + QR/Baileys on the same business line causes "Waiting for this message" on phones.
  if (config.meta.tokenAuthenticated === true && !!config.meta.phoneNumberId && activeMode() === "cloud") {
    return res.status(409).json({
      error: "This number is already connected via Meta Cloud API. Do not scan QR / link a device on the same business number. Stay on Cloud mode. QR was not started.",
      mode: activeMode(),
      qr: qrSession.snapshot(),
    });
  }
  if (config.meta.tokenAuthenticated === true && !!config.meta.phoneNumberId) {
    return res.status(409).json({
      error: "A Cloud API phone number ID is already configured. Linking QR on top of Cloud API breaks message decryption for customers. Switch stays blocked. Use Cloud messaging only.",
      mode: activeMode(),
      qr: qrSession.snapshot(),
    });
  }
  setMode("qr");
  await qrSession.start();
  res.json({ mode: "qr", qr: qrSession.snapshot() });
});

connectionRouter.post("/qr/logout", async (_req, res) => {
  await qrSession.logout();
  // Prefer Cloud when Meta credentials are already accepted — do not leave the server stuck in QR mode.
  if (config.meta.tokenAuthenticated === true && !!config.meta.phoneNumberId) setMode("cloud");
  res.json({ mode: activeMode(), qr: qrSession.snapshot() });
});

// ── Method 2: Phone number + OTP (official Meta Cloud API) ──────────────
// POST /api/connection/cloud/credentials { wabaId, accessToken, callingEnabled? }
connectionRouter.post("/cloud/credentials", async (req, res) => {
  const { wabaId, callingEnabled } = req.body || {};
  const accessToken = cleanAccessToken(req.body?.accessToken);
  const problem = credentialProblem(wabaId, accessToken);
  if (problem) return res.status(400).json({ error: problem, saved: false });
  const prev = { w: config.meta.wabaId, t: config.meta.accessToken };
  config.meta.wabaId = String(wabaId).trim();
  config.meta.accessToken = accessToken;
  try {
    await graph().get(`/${config.meta.wabaId}`, { params: { fields: "id,name" } }); // validates both
  } catch (e) {
    config.meta.wabaId = prev.w;
    config.meta.accessToken = prev.t;
    return res.status(400).json({ error: "Meta rejected these credentials: " + metaErr(e), saved: false });
  }
  if (/^[0-9a-f]{32}$/i.test(config.meta.appSecret) && /^\d{8,20}$/.test(config.meta.appId)) {
    const verdict = await inspectAccessToken({
      token: accessToken,
      appId: config.meta.appId,
      appSecret: config.meta.appSecret,
      phoneNumberId: config.meta.phoneNumberId,
      graphApiVersion: config.meta.graphApiVersion,
    });
    if (!verdict.ok) {
      config.meta.wabaId = prev.w;
      config.meta.accessToken = prev.t;
      return res.status(400).json({ error: verdict.message + " Nothing was saved.", saved: false });
    }
  }
  Repo.setSetting("meta_waba_id", config.meta.wabaId);
  const persisted = persistAccessToken(config.meta.accessToken, "credentials");
  config.meta.tokenAuthenticated = true;
  config.meta.tokenSource = persisted ? "stored" : "session";
  config.meta.tokenMessage = "Meta accepted the credentials.";
  if (typeof callingEnabled === "boolean") {
    config.calling.enabled = callingEnabled;
    Repo.setSetting("calling_enabled", String(callingEnabled));
  }
  res.json({
    ok: true,
    saved: persisted,
    persisted,
    verified: true,
    note: persisted ? "Meta accepted the credentials and the server saved the token encrypted." : "Meta accepted the credentials. They stay active until the backend restarts. To keep them, put META_ACCESS_TOKEN in .env, or set APP_ENCRYPTION_KEY so the token can be stored encrypted.",
    cloud: cloudInfo(),
  });
});

// POST /api/connection/cloud/otp/request { countryCode, phone, verifiedName, method: "SMS"|"VOICE", confirmCloudOnlyRegistration }
connectionRouter.post("/cloud/otp/request", async (req, res) => {
  const phone = validateRegistrationPhone(req.body?.countryCode, req.body?.phone);
  if (!phone.ok) return res.status(400).json({ error: phone.error, otpRequested: false });
  const rawMethod = req.body?.method;
  if (rawMethod && rawMethod !== "SMS" && rawMethod !== "VOICE") {
    return res.status(400).json({ error: "Send OTP by must be SMS or Voice call.", otpRequested: false });
  }
  const method = rawMethod === "VOICE" ? "VOICE" : "SMS";
  // Unchecked means the number must stay on the WhatsApp Business app. Do not call Meta at all.
  const blocked = cloudOnlyConfirmationMissing(req.body?.confirmCloudOnlyRegistration);
  if (blocked) return res.status(409).json({ error: blocked, otpRequested: false, coexistenceRequired: true });
  if (!config.meta.wabaId || !config.meta.accessToken) {
    return res.status(400).json({ error: "Save your WABA ID and access token first. No OTP was requested.", otpRequested: false });
  }
  const waiting = activeOtpWait();
  if (waiting) {
    return res.status(429).json({
      error: `Meta asked to wait until ${waiting.until} before another OTP request. ${waiting.message} No new OTP was sent and the number was not registered.`,
      otpRequested: false,
      retryAt: waiting.until,
    });
  }
  if (otpInflight.has(phone.e164)) {
    return res.status(429).json({ error: "An OTP request for this number is already running. Wait for it to finish.", otpRequested: false });
  }
  otpInflight.add(phone.e164);
  try {
    let id: string | undefined;
    const list = await graph().get(`/${config.meta.wabaId}/phone_numbers`, { params: { fields: "id,display_phone_number" } });
    for (const p of list.data?.data || []) {
      if (digits(p.display_phone_number) === phone.e164) id = p.id;
    }
    if (id) {
      const state = await readOnboarding(id);
      const decision = registrationDecision(state);
      if (decision.action === "adopt") {
        adoptCloudNumber(id);
        try { await graph().post(`/${config.meta.wabaId}/subscribed_apps`); } catch { /* webhook can also be set in the dashboard */ }
        return res.json({ ok: true, coexistence: true, otpRequested: false, phoneNumberId: id, message: decision.message });
      }
      if (decision.action === "refuse") return res.status(409).json({ error: decision.message, otpRequested: false, coexistenceRequired: true, phoneNumberId: id });
      if (state.codeVerification === "VERIFIED") {
        Repo.setSetting("pending_phone_number_id", id);
        Repo.setSetting("otp_verified_" + id, "1");
        return res.json({
          ok: true,
          otpRequested: false,
          alreadyVerified: true,
          connected: false,
          phoneNumberId: id,
          message: "Meta already verified this phone number (code_verification_status=VERIFIED). No new OTP was sent. is_on_biz_app is not true, so this is not WhatsApp Business app coexistence. The number is not connected until Verify & Connect sends the 6-digit PIN and Meta accepts registration. That registration is Cloud API only.",
        });
      }
    }
    if (!id) {
      const verifiedName = String(req.body?.verifiedName || "").trim();
      if (!verifiedName) return res.status(400).json({ error: "Business display name is required before Meta can add a number. No number was added and no OTP was requested.", otpRequested: false });
      const add = await graph().post(`/${config.meta.wabaId}/phone_numbers`, { cc: phone.countryCode, phone_number: phone.national, verified_name: verifiedName });
      id = add.data?.id;
      if (!id) return res.status(502).json({ error: "Meta did not return a phone number ID. No OTP was requested and nothing was registered.", otpRequested: false });
    }
    const requested = await graph().post(`/${id}/request_code`, { code_method: method, language: "en_US" });
    if (requested.data && requested.data.success === false) {
      return res.status(502).json({ error: "Meta did not accept the OTP request. No message was confirmed and the number was not registered.", otpRequested: false });
    }
    Repo.setSetting("pending_phone_number_id", id!);
    Repo.setSetting("otp_verified_" + id, "0");
    res.json({
      ok: true,
      otpRequested: true,
      coexistence: false,
      phoneNumberId: id,
      message: `Meta accepted the OTP request for +${phone.e164} by ${method === "VOICE" ? "voice call" : "SMS"}. Enter that code below. This path is Cloud API only and disconnects the WhatsApp Business mobile app. The number is not connected until Verify & Connect succeeds.`,
    });
  } catch (e) {
    const er = (e as any)?.response?.data?.error;
    const raw = String(er?.error_user_msg || er?.message || "");
    const detail = metaErr(e);
    if (otpWaitRequested(er?.code, raw)) {
      const until = rememberOtpWait(detail, raw);
      return res.status(429).json({
        error: `${detail} The next attempt is blocked until ${until}. The number was not registered.`,
        otpRequested: false,
        retryAt: until,
      });
    }
    res.status(502).json({ error: detail, otpRequested: false });
  } finally {
    otpInflight.delete(phone.e164);
  }
});

// POST /api/connection/cloud/otp/verify { code, pin, confirmCloudOnlyRegistration }
// pin = the 6-digit Cloud API two-step PIN the business chooses. It is not proof of connection by itself.
connectionRouter.post("/cloud/otp/verify", async (req, res) => {
  const blocked = cloudOnlyConfirmationMissing(req.body?.confirmCloudOnlyRegistration);
  if (blocked) return res.status(409).json({ error: blocked, connected: false, coexistenceRequired: true });
  const id = Repo.getSetting("pending_phone_number_id");
  if (!id) return res.status(400).json({ error: "Request an OTP first. Nothing was registered.", connected: false });
  if (!config.meta.wabaId || !config.meta.accessToken) {
    return res.status(400).json({ error: "Save your WABA ID and access token first. Nothing was registered.", connected: false });
  }
  let stage: "status" | "otp" | "register" = "status";
  try {
    const state = await readOnboarding(id);
    const decision = registrationDecision(state);
    if (decision.action === "refuse") return res.status(409).json({ error: decision.message, connected: false, coexistenceRequired: true });
    if (decision.action === "adopt") {
      adoptCloudNumber(id);
      try { await graph().post(`/${config.meta.wabaId}/subscribed_apps`); } catch { /* best effort — webhook can also be set in the dashboard */ }
      return res.json({ ok: true, connected: true, coexistence: true, mode: "cloud", message: decision.message, cloud: cloudInfo() });
    }
    const alreadyVerified = state.codeVerification === "VERIFIED" || Repo.getSetting("otp_verified_" + id) === "1";
    if (!alreadyVerified) {
      const codeErr = otpCodeProblem(req.body?.code);
      if (codeErr) return res.status(400).json({ error: codeErr, connected: false });
      stage = "otp";
      await graph().post(`/${id}/verify_code`, { code: digits(req.body?.code) });
      Repo.setSetting("otp_verified_" + id, "1");
    }
    stage = "register";
    const pinErr = pinProblem(req.body?.pin);
    if (pinErr) return res.status(400).json({ error: pinErr, connected: false, otpVerified: true });
    // Only reached when Meta says the number is NOT on the WhatsApp Business app, and the caller confirmed Cloud API-only registration.
    await graph().post(`/${id}/register`, { messaging_product: "whatsapp", pin: String(req.body.pin).trim() });
    try { await graph().post(`/${config.meta.wabaId}/subscribed_apps`); } catch { /* best effort — webhook can also be set in the dashboard */ }

    adoptCloudNumber(id);
    res.json({
      ok: true,
      connected: true,
      coexistence: false,
      mode: "cloud",
      message: "Meta registered this number for Cloud API only. The WhatsApp Business mobile app is disconnected for this number. This ran only because Cloud API-only registration was confirmed.",
      cloud: cloudInfo(),
    });
  } catch (e) {
    const detail = metaErr(e);
    const error = stage === "otp"
      ? `Meta did not accept the OTP. The number was not registered. ${detail}`
      : stage === "register"
        ? `Meta did not accept the two-step PIN registration. The number was not registered. ${detail}`
        : `Meta could not be checked. Nothing was registered. ${detail}`;
    res.status(502).json({ error, connected: false, otpVerified: stage === "register" });
  }
});

// POST /api/connection/mode { mode: "mock" | "qr" | "cloud" } — switch without losing saved sessions
connectionRouter.post("/mode", async (req, res) => {
  const mode = req.body?.mode as WaMode;
  if (!["mock", "qr", "cloud"].includes(mode)) return res.status(400).json({ error: "mode must be mock, qr or cloud" });
  if (mode === "cloud" && !config.meta.phoneNumberId) return res.status(400).json({ error: "No Cloud API number connected yet." });
  if (mode === "cloud" && config.meta.tokenAuthenticated !== true) return res.status(400).json({ error: "Meta has not accepted the access token, so the number was not marked connected." });
  if (mode === "qr" && config.meta.tokenAuthenticated === true && !!config.meta.phoneNumberId) {
    return res.status(409).json({ error: "Cannot switch to QR while a Cloud API number is connected. That mix causes undeliverable customer messages." });
  }
  setMode(mode);
  if (mode === "cloud") {
    try { await qrSession.logout(); } catch { /* best effort */ }
  }
  res.json({ mode: activeMode() });
});

// ── Meta setup checks (use these after filling in .env — they call the real Graph API) ──────────────

// GET /api/connection/cloud/verify
// Proves the access token + Phone Number ID are valid and shows whether the WABA is subscribed to this app's webhooks.
// Returns display info only — never the token or any secret.
connectionRouter.get("/cloud/verify", async (_req, res) => {
  const { phoneNumberId, accessToken, wabaId } = config.meta;
  const missing: string[] = [];
  if (!phoneNumberId) missing.push("META_PHONE_NUMBER_ID");
  if (!accessToken) missing.push("META_ACCESS_TOKEN");
  if (missing.length) return res.status(400).json({ ok: false, error: `Missing: ${missing.join(", ")}` });

  const out: any = { ok: false, webhookUrl: webhookUrl() || null, appSecretSet: !!config.meta.appSecret, verifyTokenSet: !!config.meta.webhookVerifyToken };
  try {
    const r = await graph().get(`/${phoneNumberId}`, { params: { fields: "display_phone_number,verified_name,quality_rating,code_verification_status" } });
    out.phoneNumber = { id: phoneNumberId, display: r.data?.display_phone_number, verifiedName: r.data?.verified_name, quality: r.data?.quality_rating, codeVerification: r.data?.code_verification_status };
    config.meta.tokenAuthenticated = true;
    config.meta.tokenMessage = "Meta accepted this access token.";
    out.ok = true;
    out.authenticated = true;
    out.connected = activeMode() === "cloud";
  } catch (e) {
    config.meta.tokenAuthenticated = false;
    config.meta.tokenSource = "none";
    config.meta.tokenMessage = metaErr(e);
    return res.status(502).json({ ...out, ok: false, authenticated: false, connected: false, error: "Meta rejected the Phone Number ID / access token: " + config.meta.tokenMessage });
  }
  try {
    const state = await readOnboarding(phoneNumberId);
    const decision = registrationDecision(state);
    out.coexistence = { isOnBizApp: state.isOnBizApp, platformType: state.platformType, active: decision.action === "adopt", message: decision.message };
  } catch (e) {
    out.coexistence = null;
    out.coexistenceWarning = "Could not read coexistence status (is_on_biz_app, platform_type): " + metaErr(e);
  }
  if (wabaId) {
    try {
      const list = await graph().get(`/${wabaId}/phone_numbers`, { params: { fields: "id,display_phone_number,code_verification_status,platform_type,is_on_biz_app" } });
      out.numbers = (list.data?.data || []).map((p: any) => ({
        id: p.id,
        display: p.display_phone_number || null,
        codeVerification: p.code_verification_status || null,
        platformType: p.platform_type || null,
        isOnBizApp: p.is_on_biz_app === true ? true : p.is_on_biz_app === false ? false : null,
      }));
    } catch (e) {
      out.numbers = [];
      out.numbersWarning = metaErr(e);
    }
    try {
      const s = await graph().get(`/${wabaId}/subscribed_apps`);
      out.wabaSubscribedApps = (s.data?.data || []).length;
      out.wabaSubscribed = out.wabaSubscribedApps > 0;
    } catch (e) {
      out.wabaSubscribed = null;
      out.wabaWarning = "Could not read the WABA's app subscriptions: " + metaErr(e);
    }
  } else {
    out.wabaSubscribed = null;
    out.wabaWarning = "META_WABA_ID is not set, so webhook subscription could not be checked.";
  }
  res.json(out);
});

// POST /api/connection/cloud/subscribe — subscribes this Meta app to the WABA's webhooks (messages + statuses).
connectionRouter.post("/cloud/subscribe", async (_req, res) => {
  if (!config.meta.wabaId || !config.meta.accessToken) return res.status(400).json({ error: "META_WABA_ID and META_ACCESS_TOKEN are required." });
  try {
    await graph().post(`/${config.meta.wabaId}/subscribed_apps`);
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: metaErr(e) });
  }
});

// GET /api/connection/cloud/config-check: checks the Meta settings for common mistakes (wrong ID type, "Bearer " prefix,
// http:// or localhost webhook address, old Graph version...). Offline check: it calls no Meta API and returns no secret values.
connectionRouter.get("/cloud/config-check", (_req, res) => {
  const issues = validateMetaConfig({
    wabaId: config.meta.wabaId,
    phoneNumberId: config.meta.phoneNumberId,
    accessToken: config.meta.accessToken,
    appSecret: config.meta.appSecret,
    webhookVerifyToken: config.meta.webhookVerifyToken,
    graphApiVersion: config.meta.graphApiVersion,
    publicBaseUrl: config.publicBaseUrl,
    appId: config.meta.appId,
    embeddedSignupConfigId: config.meta.embeddedSignupConfigId,
  });
  if (config.meta.accessToken && config.meta.tokenAuthenticated !== true) {
    issues.push({ level: "error", field: "META_ACCESS_TOKEN", message: config.meta.tokenMessage || "Meta has not accepted the access token. The WhatsApp number is not connected." });
  }
  res.json({ ok: !issues.some((i) => i.level === "error"), authenticated: config.meta.tokenAuthenticated === true, connected: false, issues, webhookUrl: webhookUrl() || null });
});

let appDomainCache: { at: number; domains: string[] | null; websiteSet: boolean | null } | null = null;
let portfolioCache: { at: number; id: string | null; name: string | null } | null = null;
let portfolioFailUntil = 0;
let appDomainFailUntil = 0;

function envPortfolio(): { id: string | null; name: string | null } {
  const id = /^\d{8,20}$/.test(config.meta.businessPortfolioId) ? config.meta.businessPortfolioId : null;
  const name = config.meta.businessPortfolioName ? config.meta.businessPortfolioName.replace(/[\r\n]/g, " ").slice(0, 80) : null;
  return { id, name };
}

/** Read-only. The id is the portfolio that owns the configured WABA. It does not start signup. */
async function readOwnerBusiness(): Promise<{ id: string | null; name: string | null }> {
  if (portfolioCache && Date.now() - portfolioCache.at < 10 * 60 * 1000) return { id: portfolioCache.id, name: portfolioCache.name };
  const fallback = envPortfolio();
  if (Date.now() < portfolioFailUntil) return fallback.id ? fallback : { id: null, name: null };
  // Never hit Graph with a rejected token — status polling was burning WABA rate limit (#80008).
  if (!/^\d{8,20}$/.test(config.meta.wabaId) || !config.meta.accessToken || config.meta.tokenAuthenticated !== true) {
    return fallback.id ? fallback : { id: null, name: null };
  }
  try {
    const r = await axios.get(`https://graph.facebook.com/${config.meta.graphApiVersion}/${config.meta.wabaId}`, {
      params: { fields: "owner_business_info" },
      headers: { Authorization: `Bearer ${config.meta.accessToken}` },
      timeout: 15000,
    });
    const info = r.data?.owner_business_info;
    const id = /^\d{8,20}$/.test(String(info?.id || "")) ? String(info.id) : fallback.id;
    const name = info?.name ? String(info.name).replace(/[\r\n]/g, " ").slice(0, 80) : fallback.name;
    portfolioCache = { at: Date.now(), id, name };
    portfolioFailUntil = 0;
    console.info("[coexistence] Business portfolio for the configured WhatsApp account is " + (id ? "present" : "missing") + ". Signup was not started.");
    return { id, name };
  } catch (e) {
    const code = Number((e as any)?.response?.data?.error?.code);
    portfolioFailUntil = Date.now() + (code === 80008 ? 60 * 60 * 1000 : 5 * 60 * 1000);
    if (fallback.id) {
      portfolioCache = { at: Date.now(), id: fallback.id, name: fallback.name };
      console.info("[coexistence] Could not read the Business portfolio from Meta; using META_BUSINESS_PORTFOLIO_ID. Signup was not started. " + metaErr(e));
      return fallback;
    }
    console.info("[coexistence] Could not read the Business portfolio. Signup was not started. " + metaErr(e));
    return { id: null, name: null };
  }
}

/** Read-only. Uses the app token, never the user token, and never returns the secret. */
async function readAppDomains(): Promise<{ domains: string[] | null; websiteSet: boolean | null }> {
  if (appDomainCache && Date.now() - appDomainCache.at < 10 * 60 * 1000) {
    return { domains: appDomainCache.domains, websiteSet: appDomainCache.websiteSet };
  }
  if (Date.now() < appDomainFailUntil) return { domains: appDomainCache?.domains ?? null, websiteSet: appDomainCache?.websiteSet ?? null };
  const secretUsable = /^[0-9a-f]{32}$/i.test(config.meta.appSecret) && /^\d{8,20}$/.test(config.meta.appId);
  if (!secretUsable) return { domains: null, websiteSet: null };
  try {
    const r = await axios.get(`https://graph.facebook.com/${config.meta.graphApiVersion}/${config.meta.appId}`, {
      params: { fields: "app_domains,website_url", access_token: `${config.meta.appId}|${config.meta.appSecret}` },
      timeout: 15000,
    });
    const domains = Array.isArray(r.data?.app_domains) ? r.data.app_domains.map((d: unknown) => String(d)) : [];
    const websiteSet = !!r.data?.website_url;
    appDomainCache = { at: Date.now(), domains, websiteSet };
    appDomainFailUntil = 0;
    console.info(`[coexistence] Meta App Domains: ${domains.length ? domains.join(", ") : "empty"}. Website URL: ${websiteSet ? "set" : "empty"}. Signup was not started.`);
    return { domains, websiteSet };
  } catch (e) {
    appDomainFailUntil = Date.now() + 60 * 1000;
    console.info("[coexistence] Could not read App Domains: " + metaErr(e) + " Signup was not started.");
    return { domains: null, websiteSet: null };
  }
}

// GET /api/connection/cloud/coexistence/setup
// Public ids the separate signup page needs. Never returns the app secret or an access token.
connectionRouter.get("/cloud/coexistence/setup", async (_req, res) => {
  const domains = await readAppDomains();
  const portfolio = await readOwnerBusiness();
  let numberAdopted: boolean | null = null;
  if (config.meta.phoneNumberId && config.meta.accessToken && config.meta.tokenAuthenticated === true) {
    try {
      numberAdopted = registrationDecision(await readOnboarding(config.meta.phoneNumberId)).action === "adopt";
    } catch {
      numberAdopted = null;
    }
  }
  res.json({
    ...coexistencePublic(domains, numberAdopted),
    appDomains: domains.domains,
    websiteUrlSet: domains.websiteSet,
    businessPortfolioId: portfolio.id,
    businessPortfolioName: portfolio.name,
    wabaId: config.meta.wabaId || null,
  });
});

// GET /api/connection/cloud/coexistence/status — read-only. Does not register or sync.
connectionRouter.get("/cloud/coexistence/status", async (_req, res) => {
  if (!config.meta.phoneNumberId || !config.meta.accessToken) {
    return res.json({ verified: false, fullyComplete: false, message: "No Cloud API number is saved yet. Coexistence has not been verified." });
  }
  try {
    const state = await readOnboarding(config.meta.phoneNumberId);
    const decision = registrationDecision(state);
    const domains = await readAppDomains();
    const setup = coexistencePublic(domains, decision.action === "adopt");
    res.json({
      verified: decision.action === "adopt",
      fullyComplete: setup.eligibility.fullyComplete === true,
      phoneNumberId: config.meta.phoneNumberId,
      isOnBizApp: state.isOnBizApp,
      platformType: state.platformType,
      message: decision.message,
      eligibility: setup.eligibility,
      solutionPartner: setup.solutionPartner,
      embeddedSignupLaunchReady: setup.ready,
      missing: setup.missing,
      checkedAt: new Date().toISOString(),
    });
  } catch (e) {
    res.status(502).json({ verified: false, fullyComplete: false, error: "Could not read coexistence status: " + metaErr(e) });
  }
});

// POST /api/connection/cloud/coexistence/complete
// Server-side code exchange for FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING only.
connectionRouter.post("/cloud/coexistence/complete", async (req, res) => {
  const missing = coexistenceSetupMissing({
    appId: config.meta.appId,
    configId: config.meta.embeddedSignupConfigId,
    appSecret: config.meta.appSecret,
    graphApiVersion: config.meta.graphApiVersion,
  });
  if (missing.length) return res.status(400).json({ error: "Coexistence signup is not configured. Missing: " + missing.join(", ") + ".", verified: false });
  if (!/^[0-9a-f]{32}$/i.test(config.meta.appSecret)) {
    return res.status(400).json({ error: "META_APP_SECRET is not a 32-character hex App secret, so the authorization code was not sent to Meta. In App Dashboard open App settings > Basic > App secret, replace the value in the backend .env, and restart. Nothing was registered.", verified: false });
  }
  const parsed = validateCoexistenceCode(req.body || {});
  if (!parsed.ok) {
    console.info("[coexistence] completion refused before code exchange. event=" + String(req.body?.event || "none") + " hasWaba=" + /^\d{10,20}$/.test(String(req.body?.wabaId || "").replace(/\D/g, "")));
    return res.status(400).json({ error: parsed.error });
  }
  const hasBusiness = /^\d{8,20}$/.test(String(req.body?.businessId || "").replace(/\D/g, ""));
  console.info("[coexistence] coexistence finish accepted for code exchange. hasPhone=" + !!parsed.phoneNumberId + " hasBusinessPortfolio=" + hasBusiness);
  try {
    const result = await completeCoexistenceSignup(parsed);
    if (!result.ok) return res.status(result.status).json({ error: result.error, numbers: result.numbers, verified: false });
    const { status: _status, ...body } = result;
    res.status(200).json(body);
  } catch (e: any) {
    res.status(502).json({ error: e?.message || "Coexistence signup failed. Nothing was registered." });
  }
});

/** GET /api/connection/integration-tasks — pending/completed checklist. Never returns secrets. */
connectionRouter.get("/integration-tasks", async (_req, res) => {
  try {
    const report = await buildIntegrationReport({ refreshSubscriptions: false });
    res.json(report);
  } catch (e: any) {
    res.status(500).json({ error: "Could not build integration task report: " + (e?.message || "unknown error") });
  }
});

/**
 * POST /api/connection/integration-tasks/refresh
 * Re-subscribes WABA + WhatsApp webhook fields when authorized, then returns a fresh checklist.
 * Does not register numbers, invent config IDs, or send customer messages.
 */
connectionRouter.post("/integration-tasks/refresh", async (_req, res) => {
  try {
    const webhook = await ensureWhatsAppWebhookSubscriptions();
    const waba = await ensureWabaAppSubscription();
    const report = await buildIntegrationReport({ refreshSubscriptions: false });
    res.json({
      refreshed: {
        webhookFields: { success: webhook.success, confirmedFields: webhook.confirmedFields, missingFields: webhook.missingFields, detail: webhook.detail },
        wabaSubscription: waba,
      },
      report,
    });
  } catch (e: any) {
    res.status(500).json({ error: "Refresh failed: " + (e?.message || "unknown error") });
  }
});
