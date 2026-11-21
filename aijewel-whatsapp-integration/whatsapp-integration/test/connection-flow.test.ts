/**
 * Offline tests for Save Credentials, OTP, Verify, and coexistence safety.
 * Meta's Graph API is simulated. No phone number is registered for real.
 * Run: npm run test:connection
 */
import path from "path";
import os from "os";
import fs from "fs";
const Module = require("module");

const TOKEN = "EAAFAKE_ACCESS_TOKEN_FOR_UNIT_TEST_123456";
const SECRET = "unit-app-secret-value-not-for-browser";
const WABA = "111111111111111";
const PHONE_ID = "222222222222222";
const PIN = "654321";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aijewel-conn-"));
Object.assign(process.env, {
  DATABASE_FILE: path.join(tmp, "conn.db"),
  WHATSAPP_PROVIDER: "mock",
  META_WABA_ID: "",
  META_PHONE_NUMBER_ID: "",
  META_ACCESS_TOKEN: "",
  META_APP_SECRET: SECRET,
  META_APP_ID: "",
  META_EMBEDDED_SIGNUP_CONFIG_ID: "",
  META_GRAPH_API_VERSION: "v26.0",
  META_WEBHOOK_VERIFY_TOKEN: "",
  PUBLIC_BASE_URL: "",
  APP_ENCRYPTION_KEY: "unit-test-encryption-key-0123456789",
  AUTH_REQUIRED: "false",
});

const calls: { method: string; url: string; body: any }[] = [];
let failNext: any = null;
let failUrl = "";
let phones: { id: string; display_phone_number: string }[] = [];
let onboarding: Record<string, any> = {};
let holdList: Promise<void> | null = null;
let oauthResult: any = null;
let rejectCodeRequest = false;

function metaError(code: number, message: string) {
  const err: any = new Error(message);
  err.response = { data: { error: { code, message, error_user_msg: message } } };
  return err;
}

function graph(call: { method: string; url: string; body: any }) {
  calls.push({ method: call.method, url: call.url, body: call.body });
  if (failNext && (!failUrl || call.url.endsWith(failUrl))) {
    const err = failNext;
    failNext = null;
    failUrl = "";
    throw err;
  }
  const finish = () => {
    if (call.method === "GET" && call.url === `/${WABA}`) return { data: { id: WABA, name: "Shop" } };
    if (call.method === "GET" && call.url === `/${WABA}/phone_numbers`) return { data: { data: phones } };
    if (call.method === "GET" && call.url === `/${PHONE_ID}`) return { data: onboarding };
    if (call.method === "POST" && call.url === `/${WABA}/phone_numbers`) return { data: { id: PHONE_ID } };
    if (call.method === "POST" && call.url.endsWith("/request_code") && rejectCodeRequest) return { data: { success: false } };
    if (call.method === "POST" && /\/(request_code|verify_code|register|subscribed_apps)$/.test(call.url)) return { data: { success: true } };
    if (call.method === "POST" && call.url.endsWith("/smb_app_data")) return { data: { request_id: "sync-1" } };
    throw new Error("unexpected graph " + call.method + " " + call.url);
  };
  if (holdList && call.method === "GET" && call.url.endsWith("/phone_numbers")) return holdList.then(finish);
  return finish();
}

const axiosStub = {
  create: (opts: any) => ({
    get: async (url: string) => graph({ method: "GET", url, body: null }),
    post: async (url: string, body: any) => graph({ method: "POST", url, body }),
    defaults: opts,
  }),
  get: async (url: string) => {
    if (String(url).includes("oauth/access_token")) {
      calls.push({ method: "GET", url: "oauth/access_token", body: null });
      if (oauthResult instanceof Error) throw oauthResult;
      if (!oauthResult) throw new Error("oauth not stubbed");
      return { data: oauthResult };
    }
    throw new Error("direct oauth call was not expected in this test");
  },
  post: async () => { throw new Error("direct axios post was not expected in this test"); },
};

const origLoad = Module._load;
Module._load = function (request: string, parent: any, isMain: boolean) {
  const req = String(request).replace(/\\/g, "/");
  if (req === "dotenv") return { config() {} };
  if (req === "axios") return axiosStub;
  if (req.endsWith("providers/BaileysWhatsAppProvider")) {
    return { qrSession: { snapshot: () => ({ status: "disconnected" }), hasSavedSession: () => false, start: async () => {}, logout: async () => {} } };
  }
  return origLoad.call(this, request, parent, isMain);
};

const logs: string[] = [];
for (const k of ["log", "warn", "error"] as const) {
  const orig = (console as any)[k].bind(console);
  (console as any)[k] = (...a: any[]) => { logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); void orig; };
}

const { connectionRouter } = require("../src/routes/connection.routes");
const { config } = require("../src/config");
const { Repo } = require("../src/db/repo");

let pass = 0, fail = 0;
const failures: string[] = [];
const say = (s: string) => process.stdout.write(s + "\n");
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) { pass++; say("  PASS  " + name); }
  else { fail++; failures.push(name); say("  FAIL  " + name + (detail !== undefined ? "  -> " + String(detail).slice(0, 300) : "")); }
}

function invoke(method: string, path: string, body?: any) {
  const layer = connectionRouter.stack.find((l: any) => l.route && l.route.path === path && l.route.methods[method]);
  if (!layer) return Promise.resolve({ code: 404, body: { error: "no route " + path } });
  const handle = layer.route.stack[layer.route.stack.length - 1].handle;
  return new Promise<any>((resolve, reject) => {
    const res: any = { code: 200, body: undefined };
    res.status = (c: number) => { res.code = c; return res; };
    res.json = (b: any) => { res.body = b; resolve(res); return res; };
    Promise.resolve(handle({ body: body || {}, header: () => undefined, params: {}, query: {} }, res)).catch(reject);
  });
}

const posts = () => calls.filter((c) => c.method === "POST").map((c) => c.url);
const leaked = (value: any) => JSON.stringify(value || {}).includes(TOKEN) || JSON.stringify(value || {}).includes(PIN) || JSON.stringify(value || {}).includes(SECRET);

(async () => {
  say("1. Save credentials");
  let r = await invoke("post", "/cloud/credentials", {});
  check("missing fields are rejected", r.code === 400 && /required/.test(r.body.error) && r.body.saved === false);
  r = await invoke("post", "/cloud/credentials", { wabaId: "not-an-id", accessToken: TOKEN });
  check("a non-numeric WABA ID is rejected before Meta", r.code === 400 && calls.length === 0, r.body && r.body.error);
  failNext = metaError(190, "Invalid OAuth access token.");
  r = await invoke("post", "/cloud/credentials", { wabaId: WABA, accessToken: TOKEN });
  check("expired token is reported and not saved", r.code === 400 && /expired/.test(r.body.error) && r.body.saved === false && !config.meta.accessToken && !leaked(r.body));
  check("expired-token response does not echo the token", !JSON.stringify(r.body).includes(TOKEN));
  calls.length = 0;
  r = await invoke("post", "/cloud/credentials", { wabaId: WABA, accessToken: TOKEN, callingEnabled: false });
  const stored = Repo.getSetting("meta_access_token") || "";
  check("Meta accepting the token saves it encrypted", r.code === 200 && r.body.saved === true && r.body.persisted === true && stored.startsWith("enc:v1:") && !stored.includes(TOKEN) && !leaked(r.body));

  say("\n2. Send OTP");
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "12345", confirmCloudOnlyRegistration: false });
  check("invalid phone is rejected", r.code === 400 && /not a valid phone number/.test(r.body.error) && calls.length === 0);
  r = await invoke("post", "/cloud/otp/request", { countryCode: "", phone: "", confirmCloudOnlyRegistration: true });
  check("missing phone is rejected", r.code === 400 && calls.length === 0);
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", confirmCloudOnlyRegistration: false });
  check("unchecked box does not call Meta", r.code === 409 && r.body.coexistenceRequired === true && r.body.otpRequested === false && calls.length === 0 && /Nothing was added/.test(r.body.error));
  config.meta.wabaId = "";
  config.meta.accessToken = "";
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", confirmCloudOnlyRegistration: true });
  check("Cloud API OTP without saved credentials does not call Meta", r.code === 400 && /Save your WABA ID/.test(r.body.error) && calls.length === 0);

  config.meta.wabaId = WABA;
  config.meta.accessToken = TOKEN;
  phones = [{ id: PHONE_ID, display_phone_number: "+91 98765 43210" }];
  onboarding = { is_on_biz_app: true, platform_type: "NOT_APPLICABLE" };
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", confirmCloudOnlyRegistration: true });
  check("number still on the Business app is not registered even if the box is checked", r.code === 409 && r.body.otpRequested === false && !posts().some((u) => /request_code|register|phone_numbers/.test(u)));

  onboarding = { is_on_biz_app: true, platform_type: "CLOUD_API" };
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", confirmCloudOnlyRegistration: true });
  check("already-coexistent number is adopted without OTP or register", r.code === 200 && r.body.coexistence === true && r.body.otpRequested === false && !posts().some((u) => /request_code|register|phone_numbers/.test(u)));

  phones = [];
  onboarding = { is_on_biz_app: false, platform_type: "NOT_APPLICABLE" };
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", method: "SMS", confirmCloudOnlyRegistration: true });
  check("Cloud API-only OTP request calls request_code and not register", r.code === 200 && r.body.otpRequested === true && posts().some((u) => u.endsWith("/request_code")) && !posts().some((u) => u.endsWith("/register")));

  rejectCodeRequest = true;
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", confirmCloudOnlyRegistration: true });
  check("a rejected OTP request is not described as sent", r.code === 502 && r.body.otpRequested === false && /did not accept the OTP request/.test(r.body.error));
  rejectCodeRequest = false;

  failNext = metaError(136024, "Request code failed: Our servers are temporarily unavailable. Please wait for 1 hour before trying again.");
  failUrl = "/request_code";
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", confirmCloudOnlyRegistration: true });
  check("Meta's one-hour OTP wait is reported and the number is not registered", r.code === 429 && r.body.otpRequested === false && /1 hour/.test(r.body.error) && r.body.retryAt && !posts().some((u) => u.endsWith("/register")));
  const duringWait = calls.filter((c) => c.url.endsWith("/request_code")).length;
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", confirmCloudOnlyRegistration: true });
  check("a second OTP request during Meta's wait does not call Meta", r.code === 429 && r.body.otpRequested === false && calls.length === 0 && duringWait === 1);
  Repo.setSetting("otp_request_wait_until", null);
  Repo.setSetting("otp_request_wait_message", null);

  let release: () => void = () => {};
  holdList = new Promise<void>((res) => { release = res; });
  phones = [];
  calls.length = 0;
  const first = invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", confirmCloudOnlyRegistration: true });
  const second = invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", confirmCloudOnlyRegistration: true });
  const secondRes = await second;
  release();
  holdList = null;
  await first;
  check("a second OTP request while one is running is refused", secondRes.code === 429);
  const codePosts = calls.filter((c) => c.url.endsWith("/request_code")).length;
  check("only one request_code was sent for the duplicate click", codePosts === 1, codePosts);

  say("\n3. Verify and connect");
  Repo.setSetting("pending_phone_number_id", null);
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/verify", { code: "123456", pin: "12", confirmCloudOnlyRegistration: true });
  check("a PIN is not sent to Meta before an OTP has been requested", r.code === 400 && r.body.connected === false && calls.length === 0);
  r = await invoke("post", "/cloud/otp/verify", { code: "12ab", pin: PIN, confirmCloudOnlyRegistration: false });
  check("a valid PIN with the box unchecked does not call Meta", r.code === 409 && r.body.connected === false && calls.length === 0 && /was not registered/.test(r.body.error));
  Repo.setSetting("pending_phone_number_id", PHONE_ID);
  Repo.setSetting("otp_verified_" + PHONE_ID, "0");
  onboarding = { is_on_biz_app: true, platform_type: "NOT_APPLICABLE" };
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/verify", { code: "123456", pin: PIN, confirmCloudOnlyRegistration: true });
  check("verify refuses a Business-app number and does not register it", r.code === 409 && r.body.connected === false && !posts().some((u) => /verify_code|register/.test(u)));

  onboarding = { is_on_biz_app: false, platform_type: "NOT_APPLICABLE" };
  failNext = metaError(133005, "PIN mismatch");
  failUrl = "/verify_code";
  calls.length = 0;
  config.meta.phoneNumberId = "";
  r = await invoke("post", "/cloud/otp/verify", { code: "000000", pin: PIN, confirmCloudOnlyRegistration: true });
  check("Meta rejecting the OTP does not mark the number connected", r.code === 502 && r.body.connected === false && r.body.otpVerified !== true && /OTP/.test(r.body.error) && !posts().some((u) => u.endsWith("/register")) && !config.meta.phoneNumberId && !leaked(r.body));

  Repo.setSetting("otp_verified_" + PHONE_ID, "0");
  failNext = metaError(136025, "The verification code has expired");
  failUrl = "/verify_code";
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/verify", { code: "111111", pin: PIN, confirmCloudOnlyRegistration: true });
  check("an expired OTP does not register the number", r.code === 502 && r.body.connected === false && /expired/.test(r.body.error) && !posts().some((u) => u.endsWith("/register")));

  Repo.setSetting("otp_verified_" + PHONE_ID, "0");
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/verify", { code: "123456", pin: PIN, confirmCloudOnlyRegistration: true });
  check("verify succeeds only after the simulated Meta register call", r.code === 200 && r.body.connected === true && r.body.coexistence === false && posts().some((u) => u.endsWith("/verify_code")) && posts().some((u) => u.endsWith("/register")) && !leaked(r.body));

  phones = [{ id: PHONE_ID, display_phone_number: "+91 98765 43210" }];
  onboarding = { is_on_biz_app: false, platform_type: "CLOUD_API", code_verification_status: "VERIFIED" };
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/request", { countryCode: "91", phone: "9876543210", verifiedName: "AIJewel", confirmCloudOnlyRegistration: true });
  check("an already verified number does not get another OTP", r.code === 200 && r.body.otpRequested === false && r.body.alreadyVerified === true && r.body.connected === false && !posts().some((u) => /request_code|register/.test(u)));
  calls.length = 0;
  r = await invoke("post", "/cloud/otp/verify", { code: "000000", pin: PIN, confirmCloudOnlyRegistration: true });
  check("PIN registration skips a new OTP when Meta already verified the code", r.code === 200 && r.body.connected === true && !posts().some((u) => u.endsWith("/verify_code")) && posts().some((u) => u.endsWith("/register")));
  calls.length = 0;
  Repo.setSetting("pending_phone_number_id", PHONE_ID);
  Repo.setSetting("otp_verified_" + PHONE_ID, "1");
  r = await invoke("post", "/cloud/otp/verify", { code: "000000", pin: "12", confirmCloudOnlyRegistration: true });
  check("a short PIN does not register after the OTP is already verified", r.code === 400 && r.body.connected === false && r.body.otpVerified === true && !posts().some((u) => /verify_code|register/.test(u)));
  check("logs do not contain the token, PIN, or app secret", !logs.join("\n").includes(TOKEN) && !logs.join("\n").includes(PIN) && !logs.join("\n").includes(SECRET));

  say("\n4. Coexistence setup status");
  r = await invoke("get", "/cloud/coexistence/setup");
  check("missing Embedded Signup settings are named and the secret is not returned", r.code === 200 && r.body.ready === false && r.body.missing.includes("META_APP_ID") && r.body.missing.includes("META_EMBEDDED_SIGNUP_CONFIG_ID") && /Facebook Login for Business/.test((r.body.steps || []).join(" ")) && !leaked(r.body) && r.body.approvalClaimed === false);

  say("\n5. Coexistence code exchange");
  config.meta.appId = "1121384280821009";
  config.meta.embeddedSignupConfigId = "996927086760380";
  config.meta.appSecret = SECRET;
  const before = calls.length;
  r = await invoke("post", "/cloud/coexistence/complete", { code: "A".repeat(40), event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", wabaId: WABA, phoneNumberId: PHONE_ID });
  check("a non-hex app secret is not sent to Meta", r.code === 400 && r.body.verified === false && calls.length === before && /32-character hex/.test(r.body.error) && !leaked(r.body));

  const HEX = "0123456789abcdef0123456789abcdef";
  config.meta.appSecret = HEX;
  oauthResult = metaError(190, "Invalid authorization code");
  const leakCode = "AUTHCODE_SHOULD_NOT_LEAK_1234567890";
  calls.length = 0;
  r = await invoke("post", "/cloud/coexistence/complete", { code: leakCode, event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", wabaId: WABA, phoneNumberId: PHONE_ID });
  check("token exchange failure is reported and the code is not echoed", r.code === 502 && /refused the authorization code/i.test(r.body.error) && !JSON.stringify(r.body).includes(leakCode) && !JSON.stringify(r.body).includes(HEX));

  const BIZ = "EAABIZ_TOKEN_NOT_FOR_LOGS_1234567890";
  oauthResult = { access_token: BIZ };
  phones = [{ id: PHONE_ID, display_phone_number: "+1 555 0100" }];
  onboarding = { is_on_biz_app: true, platform_type: "NOT_APPLICABLE" };
  calls.length = 0;
  r = await invoke("post", "/cloud/coexistence/complete", { code: "B".repeat(40), event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", wabaId: WABA, phoneNumberId: PHONE_ID });
  check("a number still only on the Business app is not connected", r.code === 409 && r.body.verified !== true && !posts().some((u) => /register|request_code|deregister/.test(u)) && !JSON.stringify(r.body).includes(BIZ));

  onboarding = { is_on_biz_app: true, platform_type: "CLOUD_API" };
  calls.length = 0;
  r = await invoke("post", "/cloud/coexistence/complete", { code: "C".repeat(40), event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", wabaId: WABA, phoneNumberId: PHONE_ID });
  check("coexistence is confirmed only when Meta reports both fields", r.code === 200 && r.body.verified === true && r.body.isOnBizApp === true && r.body.platformType === "CLOUD_API" && !posts().some((u) => /register|request_code/.test(u)) && !JSON.stringify(r.body).includes(BIZ) && !JSON.stringify(r.body).includes(HEX));

  say(`\n${pass} passed, ${fail} failed`);
  if (failures.length) say(failures.join("\n"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("TEST CRASH", e); process.exit(2); });
