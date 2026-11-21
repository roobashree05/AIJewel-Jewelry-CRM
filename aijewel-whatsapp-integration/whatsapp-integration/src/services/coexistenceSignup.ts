import axios from "axios";
import { config, graphBaseUrl } from "../config";
import { Repo } from "../db/repo";
import { persistAccessToken, setMode } from "../connection/state";
import {
  chooseCoexistenceNumber,
  ListedCoexistenceNumber,
  readBusinessToken,
  redactSecrets,
  registrationDecision,
} from "../utils/coexistence";

function explain(err: any, secrets: string[]): string {
  const meta = err?.response?.data?.error;
  const raw = meta?.error_user_msg || meta?.message || err?.message || "Meta API error";
  return redactSecrets(String(raw), secrets);
}

async function exchangeCode(code: string): Promise<string> {
  const secrets = [config.meta.appSecret, code];
  let data: any;
  try {
    const res = await axios.get(`${graphBaseUrl()}/oauth/access_token`, {
      params: { client_id: config.meta.appId, client_secret: config.meta.appSecret, code },
      timeout: 20000,
    });
    data = res.data;
  } catch (err) {
    throw new Error("Meta refused the authorization code. " + explain(err, secrets));
  }
  const token = readBusinessToken(data);
  if (!token) {
    console.info("[coexistence] Meta token response was not a JSON business token. Code exchange stopped.");
    throw new Error("Meta did not return a business token. Nothing was saved.");
  }
  return token;
}

/**
 * Finishes WhatsApp Business App coexistence after Embedded Signup.
 * Exchanges the code on the server, checks is_on_biz_app, and never calls register, deregister, or add-phone.
 * The business token is not returned to the caller.
 */
export async function completeCoexistenceSignup(input: { code: string; wabaId: string; phoneNumberId: string | null }) {
  const token = await exchangeCode(input.code);
  const secrets = [token, config.meta.appSecret, input.code];
  const g = axios.create({
    baseURL: graphBaseUrl(),
    headers: { Authorization: `Bearer ${token}` },
    timeout: 20000,
  });

  let rows: any[] = [];
  try {
    const list = await g.get(`/${input.wabaId}/phone_numbers`, { params: { fields: "id,display_phone_number,verified_name" } });
    rows = list.data?.data || [];
  } catch (err) {
    throw new Error("Could not read phone numbers for this account. Nothing was registered. " + explain(err, secrets));
  }

  const numbers: ListedCoexistenceNumber[] = [];
  for (const row of rows) {
    const id = String(row?.id || "");
    if (!/^\d{10,20}$/.test(id)) continue;
    let isOnBizApp: boolean | null = null;
    let platformType: string | null = null;
    try {
      const info = await g.get(`/${id}`, { params: { fields: "is_on_biz_app,platform_type" } });
      const raw = info.data?.is_on_biz_app;
      isOnBizApp = raw === true ? true : raw === false ? false : null;
      platformType = info.data?.platform_type ? String(info.data.platform_type) : null;
    } catch (err) {
      console.warn("[coexistence] could not read onboarding status for a phone number:", explain(err, secrets));
    }
    numbers.push({
      id,
      display: row.display_phone_number ? String(row.display_phone_number) : null,
      verifiedName: row.verified_name ? String(row.verified_name) : null,
      isOnBizApp,
      platformType,
    });
  }

  const choice = chooseCoexistenceNumber(numbers, input.phoneNumberId);
  if (!choice.ok) {
    return { ok: false as const, status: 409, error: choice.error, numbers: numbers.map(publicNumber) };
  }

  const chosen = numbers.find((n) => n.id === choice.id)!;
  config.meta.accessToken = token;
  config.meta.wabaId = input.wabaId;
  config.meta.phoneNumberId = chosen.id;
  Repo.setSetting("meta_waba_id", input.wabaId);
  Repo.setSetting("meta_phone_number_id", chosen.id);
  Repo.setSetting("pending_phone_number_id", null);
  Repo.setSetting("coexistence_verified", "true");
  Repo.setSetting("coexistence_checked_at", new Date().toISOString());
  setMode("cloud");
  const persisted = persistAccessToken(token, "coexistence");
  config.meta.tokenAuthenticated = true;
  config.meta.tokenSource = persisted ? "stored" : "session";
  config.meta.tokenMessage = "Meta accepted the Embedded Signup business token.";

  let subscribed = false;
  let subscribeError: string | undefined;
  try {
    await g.post(`/${input.wabaId}/subscribed_apps`);
    subscribed = true;
  } catch (err) {
    subscribeError = explain(err, secrets);
  }

  const contacts = await startSync(g, chosen.id, "smb_app_state_sync", "smb_contacts_request_id", secrets);
  const history = await startSync(g, chosen.id, "history", "smb_history_request_id", secrets);
  console.log(`[coexistence] verified for phone number id ${chosen.id}. Registration was not called.`);

  const envHidesSavedToken = !!(process.env.META_ACCESS_TOKEN || "").trim();
  return {
    ok: true as const,
    status: 200,
    coexistence: registrationDecision(chosen).action === "adopt",
    verified: true,
    wabaId: input.wabaId,
    phoneNumberId: chosen.id,
    displayPhoneNumber: chosen.display,
    platformType: chosen.platformType,
    isOnBizApp: chosen.isOnBizApp,
    webhookSubscribed: subscribed,
    subscribeError,
    contactsSync: contacts,
    historySync: history,
    tokenPersisted: persisted,
    note: persisted
      ? (envHidesSavedToken
        ? "The coexistence business token is stored encrypted and is not shown. On restart, an expired META_ACCESS_TOKEN is ignored and this saved token is kept. A token in .env that Meta still accepts is used instead. Remove that .env token if this coexistence token should always be the one that is used."
        : "The coexistence business token is stored encrypted on the server and is not shown.")
      : "The business token is active until the backend restarts and is not shown. Set APP_ENCRYPTION_KEY before signing up so it can be stored encrypted. A System User token is not a substitute for this token.",
  };
}

function publicNumber(n: ListedCoexistenceNumber) {
  return { id: n.id, display: n.display, verifiedName: n.verifiedName, isOnBizApp: n.isOnBizApp, platformType: n.platformType, coexistence: registrationDecision(n).action === "adopt" };
}

async function startSync(g: any, phoneNumberId: string, syncType: "smb_app_state_sync" | "history", settingKey: string, secrets: string[]) {
  if (Repo.getSetting(settingKey)) return { status: "already-requested" };
  try {
    const res = await g.post(`/${phoneNumberId}/smb_app_data`, { messaging_product: "whatsapp", sync_type: syncType });
    const requestId = res.data?.request_id ? String(res.data.request_id) : "";
    if (requestId) Repo.setSetting(settingKey, requestId);
    return { status: "started", requestId: requestId || null };
  } catch (err) {
    return { status: "failed", error: explain(err, secrets) };
  }
}
