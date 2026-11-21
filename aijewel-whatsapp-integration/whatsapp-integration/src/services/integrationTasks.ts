import crypto from "crypto";
import axios from "axios";
import { config, webhookUrl } from "../config";
import { Repo } from "../db/repo";
import { activeMode } from "../connection/state";
import { aiStatus } from "./ai";
import { autoReplyEnabled } from "./autoReply";
import { inspectAccessToken } from "../utils/metaAuth";
import { coexistenceEligibility, coexistenceSetupMissing, registrationDecision } from "../utils/coexistence";
import { qrSession } from "../providers/BaileysWhatsAppProvider";

export type TaskState = "completed" | "pending" | "failed" | "manual" | "blocked_meta";

export interface IntegrationTask {
  id: string;
  title: string;
  state: TaskState;
  detail: string;
  retryable: boolean;
  actionRequired?: string;
}

const COEX_FIELDS = [
  "messages",
  "message_template_status_update",
  "account_update",
  "history",
  "smb_app_state_sync",
  "smb_message_echoes",
  "phone_number_name_update",
  "phone_number_quality_update",
] as const;

function digitsPhone(s: string): string {
  return String(s || "").replace(/\D/g, "");
}

async function readAppSubscriptions(appToken: string): Promise<{
  ok: boolean;
  callback: string | null;
  active: boolean | null;
  fields: string[];
  error?: string;
}> {
  try {
    const r = await axios.get(`https://graph.facebook.com/${config.meta.graphApiVersion}/${config.meta.appId}/subscriptions`, {
      params: { access_token: appToken },
      timeout: 20000,
    });
    const row = (r.data?.data || []).find((x: any) => x.object === "whatsapp_business_account") || (r.data?.data || [])[0];
    if (!row) return { ok: false, callback: null, active: null, fields: [], error: "Meta returned no whatsapp_business_account subscription." };
    const fields = Array.isArray(row.fields) ? row.fields.map((f: any) => String(f.name || f)).filter(Boolean) : [];
    return { ok: true, callback: row.callback_url ? String(row.callback_url) : null, active: row.active === true, fields };
  } catch (e: any) {
    return { ok: false, callback: null, active: null, fields: [], error: e?.response?.data?.error?.message || e?.message || "subscription read failed" };
  }
}

/** Subscribe app-level WhatsApp webhook fields. Uses app token only. Confirms by re-reading Meta. */
export async function ensureWhatsAppWebhookSubscriptions(): Promise<{
  attempted: boolean;
  success: boolean;
  confirmedFields: string[];
  missingFields: string[];
  callback: string | null;
  detail: string;
}> {
  const expected = webhookUrl();
  const secretUsable = /^[0-9a-f]{32}$/i.test(config.meta.appSecret) && /^\d{8,20}$/.test(config.meta.appId);
  if (!expected || !secretUsable || !config.meta.webhookVerifyToken) {
    return { attempted: false, success: false, confirmedFields: [], missingFields: [...COEX_FIELDS], callback: null, detail: "PUBLIC_BASE_URL, META_APP_ID/SECRET, or verify token missing." };
  }
  const appToken = `${config.meta.appId}|${config.meta.appSecret}`;
  try {
    await axios.post(
      `https://graph.facebook.com/${config.meta.graphApiVersion}/${config.meta.appId}/subscriptions`,
      null,
      {
        params: {
          object: "whatsapp_business_account",
          callback_url: expected,
          verify_token: config.meta.webhookVerifyToken,
          fields: COEX_FIELDS.join(","),
          access_token: appToken,
        },
        timeout: 25000,
      }
    );
  } catch (e: any) {
    const msg = e?.response?.data?.error?.message || e?.message || "subscribe failed";
    return { attempted: true, success: false, confirmedFields: [], missingFields: [...COEX_FIELDS], callback: null, detail: msg };
  }
  const listed = await readAppSubscriptions(appToken);
  const missing = COEX_FIELDS.filter((f) => !listed.fields.includes(f));
  Repo.setSetting("meta_webhook_fields", listed.fields.join(","));
  Repo.setSetting("meta_webhook_fields_checked_at", new Date().toISOString());
  return {
    attempted: true,
    success: listed.ok && missing.length === 0 && listed.active === true,
    confirmedFields: listed.fields,
    missingFields: missing,
    callback: listed.callback,
    detail: listed.ok
      ? missing.length
        ? "Meta accepted subscribe, but some fields are still missing on re-read."
        : "Meta confirms WhatsApp webhook fields including coexistence events."
      : listed.error || "Could not confirm subscriptions.",
  };
}

export async function ensureWabaAppSubscription(): Promise<{ success: boolean; detail: string }> {
  if (!config.meta.wabaId || !config.meta.accessToken) return { success: false, detail: "WABA or access token missing." };
  try {
    const body: any = {};
    const cb = webhookUrl();
    if (cb && config.meta.webhookVerifyToken) {
      body.override_callback_uri = cb;
      body.verify_token = config.meta.webhookVerifyToken;
    }
    await axios.post(
      `https://graph.facebook.com/${config.meta.graphApiVersion}/${config.meta.wabaId}/subscribed_apps`,
      Object.keys(body).length ? body : null,
      { headers: { Authorization: `Bearer ${config.meta.accessToken}` }, timeout: 20000 }
    );
    const list = await axios.get(`https://graph.facebook.com/${config.meta.graphApiVersion}/${config.meta.wabaId}/subscribed_apps`, {
      headers: { Authorization: `Bearer ${config.meta.accessToken}` },
      timeout: 15000,
    });
    const apps = list.data?.data || [];
    const ok = apps.some((a: any) => String(a?.whatsapp_business_api_data?.id || a?.id || "") === config.meta.appId);
    return { success: ok || apps.length > 0, detail: ok ? "WABA lists this Meta app as subscribed." : "Subscribe call succeeded; app id not clearly listed." };
  } catch (e: any) {
    return { success: false, detail: e?.response?.data?.error?.message || e?.message || "WABA subscribe failed" };
  }
}

/** Local signed webhook POST — does not contact customers. */
export async function dryRunWebhookPost(): Promise<{ ok: boolean; status: number; detail: string }> {
  const url = `http://127.0.0.1:${config.port}/api/webhook/whatsapp`;
  const payload = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: config.meta.wabaId || "0",
        changes: [
          {
            field: "account_update",
            value: { event: "INTEGRATION_DRY_RUN", message: "AIJewel local webhook dry-run; no customer traffic." },
          },
        ],
      },
    ],
  };
  const raw = JSON.stringify(payload);
  if (!/^[0-9a-f]{32}$/i.test(config.meta.appSecret)) {
    return { ok: false, status: 0, detail: "META_APP_SECRET not usable for signature." };
  }
  const sig = "sha256=" + crypto.createHmac("sha256", config.meta.appSecret).update(raw, "utf8").digest("hex");
  try {
    const r = await axios.post(url, raw, {
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig },
      timeout: 10000,
      validateStatus: () => true,
      transformRequest: [(d) => d],
    });
    return {
      ok: r.status === 200,
      status: r.status,
      detail: r.status === 200 ? "Signed account_update dry-run accepted." : `Webhook returned HTTP ${r.status}.`,
    };
  } catch (e: any) {
    return { ok: false, status: 0, detail: e?.message || "dry-run failed" };
  }
}

export async function buildIntegrationReport(opts?: { refreshSubscriptions?: boolean }): Promise<{
  generatedAt: string;
  ids: Record<string, string | null>;
  summary: { completed: number; pending: number; failed: number; manual: number; blocked_meta: number };
  tasks: IntegrationTask[];
  coexistenceFullyComplete: false;
}> {
  const tasks: IntegrationTask[] = [];
  const push = (t: IntegrationTask) => tasks.push(t);

  const expectedNumber = "918524854645";
  const appTokenOk = /^[0-9a-f]{32}$/i.test(config.meta.appSecret) && /^\d{8,20}$/.test(config.meta.appId);

  // Token
  const tokenCheck = config.meta.accessToken
    ? await inspectAccessToken({
        token: config.meta.accessToken,
        appId: config.meta.appId,
        appSecret: config.meta.appSecret,
        phoneNumberId: config.meta.phoneNumberId,
        graphApiVersion: config.meta.graphApiVersion,
      })
    : { ok: false, message: "No access token configured.", type: null, missingScopes: [] as string[], scopesChecked: false, appMatches: null, code: null, subcode: null };
  push({
    id: "token_valid",
    title: "System User access token valid",
    state: tokenCheck.ok ? "completed" : "failed",
    detail: tokenCheck.message,
    retryable: !tokenCheck.ok,
    actionRequired: tokenCheck.ok
      ? undefined
      : "Meta Business Settings > System Users > generate a token with whatsapp_business_management and whatsapp_business_messaging, assign the WABA, then update META_ACCESS_TOKEN in .env (do not paste into frontend).",
  });

  // IDs present
  push({
    id: "ids_configured",
    title: "WABA / Phone / App / Portfolio IDs configured",
    state:
      /^\d{8,20}$/.test(config.meta.wabaId) && /^\d{8,20}$/.test(config.meta.phoneNumberId) && /^\d{8,20}$/.test(config.meta.appId)
        ? "completed"
        : "pending",
    detail: `app=${config.meta.appId || "missing"} waba=${config.meta.wabaId || "missing"} phone=${config.meta.phoneNumberId || "missing"} portfolio=${config.meta.businessPortfolioId || "unset"}`,
    retryable: false,
  });

  // Live WABA/phone match
  let numberAdopted: boolean | null = null;
  let display: string | null = null;
  if (tokenCheck.ok && config.meta.wabaId && config.meta.phoneNumberId) {
    try {
      const phones = await axios.get(`https://graph.facebook.com/${config.meta.graphApiVersion}/${config.meta.wabaId}/phone_numbers`, {
        params: { fields: "id,display_phone_number,verified_name,code_verification_status,platform_type,is_on_biz_app", access_token: config.meta.accessToken },
        timeout: 20000,
      });
      const list = phones.data?.data || [];
      const match = list.find((p: any) => String(p.id) === config.meta.phoneNumberId || digitsPhone(p.display_phone_number) === expectedNumber);
      if (!match) {
        push({ id: "phone_match", title: "Phone matches +91 85248 54645", state: "failed", detail: "Configured phone not found on WABA.", retryable: true });
      } else {
        display = match.display_phone_number || null;
        const decision = registrationDecision({
          isOnBizApp: match.is_on_biz_app === true ? true : match.is_on_biz_app === false ? false : null,
          platformType: match.platform_type ? String(match.platform_type) : null,
          codeVerification: match.code_verification_status ? String(match.code_verification_status) : null,
        });
        numberAdopted = decision.action === "adopt";
        push({
          id: "phone_match",
          title: "Phone matches +91 85248 54645",
          state: digitsPhone(match.display_phone_number) === expectedNumber ? "completed" : "failed",
          detail: `${match.display_phone_number} id=${match.id} platform=${match.platform_type} is_on_biz_app=${match.is_on_biz_app}`,
          retryable: false,
        });
        push({
          id: "number_cloud_biz",
          title: "Number on WhatsApp Business app + Cloud API",
          state: numberAdopted ? "completed" : "pending",
          detail: decision.message,
          retryable: false,
        });
      }
    } catch (e: any) {
      push({
        id: "phone_match",
        title: "Phone matches +91 85248 54645",
        state: "failed",
        detail: e?.response?.data?.error?.message || e?.message || "Graph phone list failed",
        retryable: true,
      });
    }
  }

  // WABA subscribe
  if (opts?.refreshSubscriptions) {
    const w = await ensureWabaAppSubscription();
    push({ id: "waba_subscribed", title: "WABA subscribed to Meta app", state: w.success ? "completed" : "failed", detail: w.detail, retryable: !w.success });
  } else {
    try {
      const list = await axios.get(`https://graph.facebook.com/${config.meta.graphApiVersion}/${config.meta.wabaId}/subscribed_apps`, {
        headers: { Authorization: `Bearer ${config.meta.accessToken}` },
        timeout: 15000,
      });
      const apps = list.data?.data || [];
      const ok = apps.some((a: any) => String(a?.whatsapp_business_api_data?.id || "") === config.meta.appId) || apps.length > 0;
      push({ id: "waba_subscribed", title: "WABA subscribed to Meta app", state: ok ? "completed" : "pending", detail: ok ? "Meta lists a subscribed app on this WABA." : "No subscribed apps visible.", retryable: true });
    } catch (e: any) {
      push({ id: "waba_subscribed", title: "WABA subscribed to Meta app", state: "failed", detail: e?.response?.data?.error?.message || e?.message || "read failed", retryable: true });
    }
  }

  // Webhook field subscriptions
  let subResult = opts?.refreshSubscriptions
    ? await ensureWhatsAppWebhookSubscriptions()
    : null;
  if (!subResult && appTokenOk) {
    const listed = await readAppSubscriptions(`${config.meta.appId}|${config.meta.appSecret}`);
    const missing = COEX_FIELDS.filter((f) => !listed.fields.includes(f));
    subResult = {
      attempted: false,
      success: listed.ok && missing.length === 0 && listed.active === true,
      confirmedFields: listed.fields,
      missingFields: missing,
      callback: listed.callback,
      detail: listed.error || (missing.length ? "Some coexistence fields missing." : "Fields confirmed."),
    };
    if (listed.ok && missing.length) {
      // Auto-complete missing fields when authorized
      subResult = await ensureWhatsAppWebhookSubscriptions();
    }
  }
  if (subResult) {
    const coexOk = ["history", "smb_app_state_sync", "smb_message_echoes", "account_update"].every((f) => subResult!.confirmedFields.includes(f));
    push({
      id: "webhook_fields",
      title: "WhatsApp webhook fields subscribed (incl. coexistence)",
      state: subResult.success && coexOk ? "completed" : subResult.success ? "pending" : "failed",
      detail: `${subResult.detail} Confirmed: [${subResult.confirmedFields.join(", ")}]. Missing: [${subResult.missingFields.join(", ")}]. Callback: ${subResult.callback || "none"}.`,
      retryable: !subResult.success || !coexOk,
      actionRequired: coexOk ? undefined : "Re-run refresh or set fields in Meta App Dashboard > WhatsApp > Configuration.",
    });
  }

  // Webhook GET verify
  try {
    const challenge = "aijewel_task_probe";
    const r = await axios.get(`http://127.0.0.1:${config.port}/api/webhook/whatsapp`, {
      params: { "hub.mode": "subscribe", "hub.verify_token": config.meta.webhookVerifyToken, "hub.challenge": challenge },
      timeout: 8000,
      validateStatus: () => true,
      responseType: "text",
      transformResponse: [(d) => d],
    });
    push({
      id: "webhook_get",
      title: "Webhook GET verification",
      state: r.status === 200 && String(r.data) === challenge ? "completed" : "failed",
      detail: `HTTP ${r.status}`,
      retryable: r.status !== 200,
    });
  } catch (e: any) {
    push({ id: "webhook_get", title: "Webhook GET verification", state: "failed", detail: e?.message || "failed", retryable: true });
  }

  const dry = await dryRunWebhookPost();
  push({
    id: "webhook_post_dry",
    title: "Webhook POST dry-run (signed, no customers)",
    state: dry.ok ? "completed" : "failed",
    detail: dry.detail,
    retryable: !dry.ok,
  });

  // Cloud mode / messaging readiness
  const mode = activeMode();
  push({
    id: "cloud_mode",
    title: "Cloud API mode active",
    state: mode === "cloud" && tokenCheck.ok && !!config.meta.phoneNumberId ? "completed" : "pending",
    detail: `mode=${mode} authenticated=${tokenCheck.ok}`,
    retryable: false,
  });
  push({
    id: "outbound_ready",
    title: "Outgoing message path ready (no dispatch)",
    state: mode === "cloud" && tokenCheck.ok ? "completed" : "pending",
    detail: "Provider can send when approved. No customer message was sent.",
    retryable: false,
  });
  push({
    id: "inbound_ready",
    title: "Incoming message path ready",
    state: mode === "cloud" && tokenCheck.ok && !!webhookUrl() ? "completed" : "pending",
    detail: `webhook=${webhookUrl() || "missing"} lastEvent=${Repo.getSetting("webhook_verified_at") || "n/a"}`,
    retryable: false,
  });

  const ai = aiStatus();
  push({
    id: "ai_auto_reply",
    title: "AI automatic reply configured",
    state: ai.configured && autoReplyEnabled() ? "completed" : ai.configured ? "pending" : "failed",
    detail: `configured=${ai.configured} autoReply=${autoReplyEnabled()} model=${ai.model}`,
    retryable: false,
    actionRequired: ai.configured ? (autoReplyEnabled() ? undefined : "Set AI_AUTO_REPLY=true or enable Auto reply in CRM.") : "Set ANTHROPIC_API_KEY in backend .env.",
  });

  // Embedded signup config
  const missingSetup = coexistenceSetupMissing({
    appId: config.meta.appId,
    configId: config.meta.embeddedSignupConfigId,
    appSecret: config.meta.appSecret,
    graphApiVersion: config.meta.graphApiVersion,
  });
  push({
    id: "embedded_signup_config",
    title: "WhatsApp Embedded Signup Configuration ID",
    state: missingSetup.includes("META_EMBEDDED_SIGNUP_CONFIG_ID") ? "manual" : "completed",
    detail: missingSetup.includes("META_EMBEDDED_SIGNUP_CONFIG_ID")
      ? "Empty. Meta has no Graph API to create Facebook Login for Business Embedded Signup configs. Must be created in the dashboard (WhatsApp Embedded Signup, not General Login)."
      : `Config id present (not printed).`,
    retryable: false,
    actionRequired: missingSetup.includes("META_EMBEDDED_SIGNUP_CONFIG_ID")
      ? "developers.facebook.com/apps > AIJewel CRM > Facebook Login for Business > Configurations > Create > WhatsApp Embedded Signup > copy Configuration ID into META_EMBEDDED_SIGNUP_CONFIG_ID and restart."
      : undefined,
  });

  // Sync evidence
  const historySeen = Repo.getSetting("coexistence_history_seen") === "true" || !!Repo.getSetting("history_sync_progress");
  const contactsSeen = Repo.getSetting("coexistence_contacts_seen") === "true" || !!Repo.getSetting("smb_contacts_request_id");
  const echoSeen = Repo.getSetting("coexistence_echo_seen") === "true";
  push({ id: "sync_history", title: "History sync webhook observed", state: historySeen ? "completed" : "pending", detail: historySeen ? "Evidence stored." : "No history webhook stored yet.", retryable: false });
  push({ id: "sync_contacts", title: "Contact sync webhook observed", state: contactsSeen ? "completed" : "pending", detail: contactsSeen ? "Evidence stored." : "No smb_app_state_sync stored yet.", retryable: false });
  push({ id: "sync_echo", title: "Business-app message echo observed", state: echoSeen ? "completed" : "pending", detail: echoSeen ? "Evidence stored." : "No smb_message_echoes stored yet.", retryable: false });

  // Tech provider / partner
  const partner = config.meta.solutionPartner;
  const partnerConfigured = /^\d{8,20}$/.test(partner.appId) && /^\d{8,20}$/.test(partner.configId);
  push({
    id: "tech_provider",
    title: "Tech Provider / Solution Partner eligibility",
    state: "blocked_meta",
    detail: "Meta docs require Solution Partner or Tech Provider for WhatsApp Business app onboarding (coexistence Embedded Signup). This CRM cannot confirm approval. Business Verification was not submitted.",
    retryable: false,
    actionRequired: "Either complete Meta Tech Provider onboarding (may need Business Verification), or approve a Solution Partner and provide Partner App ID + Embedded Signup config ID.",
  });
  push({
    id: "solution_partner",
    title: "Solution Partner alternative configured",
    state: partnerConfigured ? (partner.enabled ? "completed" : "pending") : "manual",
    detail: partnerConfigured ? `enabled=${partner.enabled}` : "Partner placeholders empty; no assets transferred.",
    retryable: false,
    actionRequired: partnerConfigured ? undefined : "When you approve a partner, set META_SOLUTION_PARTNER_APP_ID, META_SOLUTION_PARTNER_CONFIG_ID, and META_SOLUTION_PARTNER_ENABLED=true.",
  });

  // App domains
  if (appTokenOk) {
    try {
      const app = await axios.get(`https://graph.facebook.com/${config.meta.graphApiVersion}/${config.meta.appId}`, {
        params: { fields: "app_domains,website_url", access_token: `${config.meta.appId}|${config.meta.appSecret}` },
        timeout: 15000,
      });
      const domains = Array.isArray(app.data?.app_domains) ? app.data.app_domains.map(String) : [];
      const website = !!app.data?.website_url;
      push({
        id: "app_domains",
        title: "App Domains and Website URL",
        state: domains.length && website ? "completed" : "manual",
        detail: `domains=[${domains.join(", ")}] website=${website ? "set" : "empty"}`,
        retryable: false,
        actionRequired: domains.length && website ? undefined : "App settings > Basic: set App Domains and Website to the public CRM host/URL.",
      });
      const eligibility = coexistenceEligibility({
        launchReady: missingSetup.length === 0,
        numberAdopted,
        appDomainsConfigured: domains.length > 0,
        websiteConfigured: website,
        historySyncSeen: historySeen,
        contactsSyncSeen: contactsSeen,
        messageEchoSeen: echoSeen,
        partnerEnabled: partner.enabled === true,
        partnerConfigured,
      });
      push({
        id: "coexistence_complete",
        title: "Full Coexistence product complete",
        state: "pending",
        detail: `fullyComplete=${eligibility.fullyComplete}. Reasons: ${eligibility.incompleteReasons.slice(0, 4).join(" | ")}`,
        retryable: false,
        actionRequired: "Do not mark complete until Embedded Signup config exists (or partner path), Meta eligibility is satisfied, and history/contacts/echo sync are verified.",
      });
    } catch (e: any) {
      push({ id: "app_domains", title: "App Domains and Website URL", state: "failed", detail: e?.response?.data?.error?.message || e?.message || "read failed", retryable: true });
    }
  }

  // QR preserved note
  const qr = qrSession.snapshot();
  push({
    id: "qr_untouched",
    title: "QR session not disconnected by this audit",
    state: "completed",
    detail: `qrStatus=${qr.status} (not modified by integration tasks)`,
    retryable: false,
  });

  const summary = {
    completed: tasks.filter((t) => t.state === "completed").length,
    pending: tasks.filter((t) => t.state === "pending").length,
    failed: tasks.filter((t) => t.state === "failed").length,
    manual: tasks.filter((t) => t.state === "manual").length,
    blocked_meta: tasks.filter((t) => t.state === "blocked_meta").length,
  };

  return {
    generatedAt: new Date().toISOString(),
    ids: {
      appId: config.meta.appId || null,
      businessPortfolioId: config.meta.businessPortfolioId || null,
      wabaId: config.meta.wabaId || null,
      phoneNumberId: config.meta.phoneNumberId || null,
      displayPhoneNumber: display,
      embeddedSignupConfigIdSet: config.meta.embeddedSignupConfigId ? "true" : "false",
      graphApiVersion: config.meta.graphApiVersion,
      webhookUrl: webhookUrl(),
      mode,
    },
    summary,
    tasks,
    coexistenceFullyComplete: false,
  };
}
