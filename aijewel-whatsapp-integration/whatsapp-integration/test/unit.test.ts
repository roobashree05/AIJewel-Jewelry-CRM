/**
 * Offline unit tests for the security, configuration and database-migration code.
 * No network, no Meta account and no extra packages needed. Uses only Node built-ins (SQLite via node:sqlite).
 * Run:  npm run test:unit
 */
import path from "path";
import os from "os";
import fs from "fs";
import crypto from "crypto";
const Module = require("module");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aijewel-unit-"));
Object.assign(process.env, { DATABASE_FILE: path.join(tmp, "unit.db") });
delete process.env.NODE_ENV;

// dotenv only reads a .env file; the tests set their own environment, so a no-op stand-in is enough.
const origLoad = Module._load;
Module._load = function (request: string, parent: any, isMain: boolean) {
  if (request === "dotenv") return { config() {} };
  return origLoad.call(this, request, parent, isMain);
};

let pass = 0, fail = 0;
const failures: string[] = [];
const say = (s: string) => process.stdout.write(s + "\n");
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) { pass++; say("  PASS  " + name); }
  else { fail++; failures.push(name); say("  FAIL  " + name + (detail !== undefined ? "  -> " + String(detail) : "")); }
}

const { config, webhookUrl } = require("../src/config");
const { encryptSecret, decryptSecret, isEncrypted, redact } = require("../src/utils/secrets");
const A = require("../src/auth/auth");
const { validateMetaConfig } = require("../src/utils/metaConfig");
const { registrationDecision, cloudOnlyConfirmationMissing, validateCoexistenceCode, chooseCoexistenceNumber, readBusinessToken, redactSecrets, coexistenceSetupMissing, coexistenceSetupSteps } = require("../src/utils/coexistence");
const { validateRegistrationPhone } = require("../src/utils/phone");
const { credentialProblem, pinProblem, otpCodeProblem, otpWaitRequested, otpWaitUntil } = require("../src/utils/registration");
const { sendBlockedReason } = require("../src/utils/sendGuard");
const { rateLimit } = require("../src/middleware/security");
const { runMigrations, MIGRATIONS } = require("../src/db/migrations");
const { isAllowedOrigin } = require("../src/utils/cors");
const { DatabaseSync } = require("node:sqlite");

(async () => {
  say("1. Secret encryption (Meta token stored in the database)");
  const KEY = "unit-test-encryption-key-0123456789";
  const enc = encryptSecret("EAAFAKE_TOKEN_VALUE_123", KEY);
  check("encrypted text does not contain the token", !enc.includes("EAAFAKE") && isEncrypted(enc));
  check("decrypts back with the right key", decryptSecret(enc, KEY) === "EAAFAKE_TOKEN_VALUE_123");
  check("wrong key cannot decrypt", decryptSecret(enc, "another-key-another-key-123456") === null);
  check("tampered data is rejected", decryptSecret(enc.slice(0, -3) + "AAA", KEY) === null);
  check("two encryptions of the same text differ (random IV)", encryptSecret("x".repeat(10), KEY) !== encryptSecret("x".repeat(10), KEY));
  check("older plain-text value is still readable (nothing lost)", decryptSecret("plain-old-token", "") === "plain-old-token");
  check("encrypted value without a key returns null, never garbage", decryptSecret(enc, "") === null);
  check("too-short key is refused", (() => { try { encryptSecret("a", "short"); return false; } catch { return true; } })());
  check("redact removes secrets from log text", redact("token=ABCDEF123456 failed", ["ABCDEF123456"]) === "token=[redacted] failed");

  say("\n2. Passwords");
  const h = A.hashPassword("Correct-Horse-9");
  check("hash is not the password and is salted", !h.includes("Correct-Horse-9") && h !== A.hashPassword("Correct-Horse-9"));
  check("right password verifies", A.verifyPassword("Correct-Horse-9", h));
  check("wrong password fails", !A.verifyPassword("correct-horse-9", h));
  check("garbage stored hash fails safely", !A.verifyPassword("x", "nonsense") && !A.verifyPassword("x", ""));
  check("weak passwords are flagged", !!A.passwordProblem("short1") && !!A.passwordProblem("onlyletterslong") && A.passwordProblem("Longer-pass-12") === null);

  say("\n3. JWT");
  const SECRET = "s".repeat(40);
  const user = { id: "u1", email: "a@b.co", name: "Asha", role: "agent" as const };
  const now = 1_800_000_000;
  const tok = A.signJwt(user, SECRET, 60, now);
  const ok = A.verifyJwt(tok, SECRET, now + 10);
  check("valid token verifies and carries the role", !!ok && ok.role === "agent" && ok.email === "a@b.co");
  check("expired token rejected", A.verifyJwt(tok, SECRET, now + 61 * 60) === null);
  check("wrong secret rejected", A.verifyJwt(tok, "t".repeat(40), now + 10) === null);
  const [hd, bd, sg] = tok.split(".");
  const forgedBody = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(bd, "base64url").toString()), role: "admin" })).toString("base64url");
  check("role tampering rejected", A.verifyJwt(`${hd}.${forgedBody}.${sg}`, SECRET, now + 10) === null);
  const noneHead = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  check("alg:none token rejected", A.verifyJwt(`${noneHead}.${bd}.`, SECRET, now + 10) === null);
  check("garbage rejected", A.verifyJwt("abc", SECRET) === null && A.verifyJwt("", SECRET) === null);
  check("short secret refused when signing", (() => { try { A.signJwt(user, "short", 5); return false; } catch { return true; } })());
  check("bearer header parsing", A.bearerToken("Bearer abc.def.ghi") === "abc.def.ghi" && A.bearerToken("Basic xyz") === "" && A.bearerToken(undefined) === "");

  say("\n4. Login middleware and roles");
  const mkRes = () => { const r: any = { code: 0, body: null }; r.status = (c: number) => { r.code = c; return r; }; r.json = (b: any) => { r.body = b; return r; }; r.setHeader = () => r; return r; };
  const run = (mw: Function, headers: Record<string, string> = {}) => { const res = mkRes(); let nexted = false; const req: any = { header: (n: string) => headers[n.toLowerCase()], ip: "1.2.3.4" }; mw(req, res, () => (nexted = true)); return { res, nexted, req }; };
  config.auth.required = false;
  check("login OFF (local dev): request passes", run(A.authMiddleware).nexted);
  check("login OFF: actor falls back to header / Admin", A.actorOf({ header: (n: string) => (n === "X-Actor" ? "Priya" : undefined) }) === "Priya" && A.actorOf({ header: () => undefined }) === "Admin");
  config.auth.required = true; config.auth.jwtSecret = SECRET;
  check("login ON: no token -> 401", run(A.authMiddleware).res.code === 401);
  check("login ON: garbage token -> 401", run(A.authMiddleware, { authorization: "Bearer nope" }).res.code === 401);
  const live = A.signJwt(user, SECRET, 30);
  const r1 = run(A.authMiddleware, { authorization: "Bearer " + live });
  check("login ON: valid token passes and sets the user", r1.nexted && r1.req.user.id === "u1");
  check("login ON: audit actor comes from the token, NOT from a header", A.actorOf({ user: r1.req.user, header: () => "Hacker" }) === "Asha");
  check("login ON: no user and a spoofed header -> 'Unknown'", A.actorOf({ header: () => "Admin" }) === "Unknown");
  const adminTok = A.signJwt({ ...user, role: "admin" }, SECRET, 30);
  const reqA = run(A.authMiddleware, { authorization: "Bearer " + adminTok }).req;
  const asAgent = (() => { const res = mkRes(); let n = false; A.requireRole("admin")(r1.req, res, () => (n = true)); return { res, n }; })();
  const asAdmin = (() => { const res = mkRes(); let n = false; A.requireRole("admin")(reqA, res, () => (n = true)); return { res, n }; })();
  check("agent is refused on admin-only routes (403)", !asAgent.n && asAgent.res.code === 403);
  check("admin is allowed on admin-only routes", asAdmin.n);
  config.auth.required = false;

  say("\n5. Meta configuration checks");
  const good = { wabaId: "123456789012345", phoneNumberId: "987654321098765", accessToken: "E".repeat(60), appSecret: "0123456789abcdef0123456789abcdef", webhookVerifyToken: "q8Zr3kLm0pXv7TnB2wYc", graphApiVersion: "v26.0", publicBaseUrl: "https://crm-api.example.com" };
  check("a correct configuration has no errors or warnings", validateMetaConfig(good).length === 0, JSON.stringify(validateMetaConfig(good)));
  const errs = (patch: any) => validateMetaConfig({ ...good, ...patch }).filter((i: any) => i.level === "error").map((i: any) => i.field);
  check("phone number instead of Phone Number ID is caught", errs({ phoneNumberId: "+91 98410 12345" }).includes("META_PHONE_NUMBER_ID"));
  check("same value for WABA ID and Phone Number ID is caught", errs({ phoneNumberId: good.wabaId }).includes("META_PHONE_NUMBER_ID"));
  check('"Bearer " prefix on the token is caught', errs({ accessToken: "Bearer " + "E".repeat(60) }).includes("META_ACCESS_TOKEN"));
  check("quoted token is caught", errs({ accessToken: '"' + "E".repeat(60) + '"' }).includes("META_ACCESS_TOKEN"));
  check("missing app secret is an error", errs({ appSecret: "" }).includes("META_APP_SECRET"));
  check("an App secret that is not 32 hex is an error and the value is omitted", (() => { const issues = validateMetaConfig({ ...good, appSecret: "short-secret" }); const text = JSON.stringify(issues); return issues.some((i: any) => i.level === "error" && i.field === "META_APP_SECRET") && !text.includes("short-secret"); })());
  check("App ID and Embedded Signup configuration ID are checked when supplied", errs({ appId: "" }).includes("META_APP_ID") && errs({ embeddedSignupConfigId: "not-a-number" }).includes("META_EMBEDDED_SIGNUP_CONFIG_ID") && validateMetaConfig({ ...good, appId: "1121384280821009", embeddedSignupConfigId: "996927086760380" }).length === 0);
  check("http:// webhook address is an error", errs({ publicBaseUrl: "http://crm-api.example.com" }).includes("PUBLIC_BASE_URL"));
  check("localhost / private webhook address is an error", errs({ publicBaseUrl: "https://localhost:4000" }).includes("PUBLIC_BASE_URL") && errs({ publicBaseUrl: "https://192.168.1.5" }).includes("PUBLIC_BASE_URL"));
  check("bad Graph version format is an error", errs({ graphApiVersion: "26" }).includes("META_GRAPH_API_VERSION"));
  check("old Graph version (v21.0) gives a warning, not an error", validateMetaConfig({ ...good, graphApiVersion: "v21.0" }).some((i: any) => i.level === "warning" && i.field === "META_GRAPH_API_VERSION") && !errs({ graphApiVersion: "v21.0" }).length);
  check("placeholder verify token is flagged", validateMetaConfig({ ...good, webhookVerifyToken: "change-me" }).some((i: any) => i.field === "META_WEBHOOK_VERIFY_TOKEN"));
  check("sample PUBLIC_BASE_URL from .env.example is an error", errs({ publicBaseUrl: "https://your-public-domain.example.com" }).includes("PUBLIC_BASE_URL"));
  check("placeholder webhook host is an error", errs({ publicBaseUrl: "https://your-public-https-address/api/webhook/whatsapp" }).includes("PUBLIC_BASE_URL"));
  const savedBase = config.publicBaseUrl;
  config.publicBaseUrl = "https://crm.example.com/api/webhook/whatsapp";
  check("webhook URL is not doubled when PUBLIC_BASE_URL already includes the path", webhookUrl() === "https://crm.example.com/api/webhook/whatsapp");
  config.publicBaseUrl = savedBase;
  check("coexistence already active -> adopt, do not register", registrationDecision({ isOnBizApp: true, platformType: "CLOUD_API" }).action === "adopt");
  check("business app without Cloud API -> refuse registration", registrationDecision({ isOnBizApp: true, platformType: "NOT_APPLICABLE" }).action === "refuse");
  check("missing is_on_biz_app still requires the Cloud API-only confirmation before any register call", registrationDecision({ isOnBizApp: null, platformType: null }).action === "register" && /did not return is_on_biz_app/.test(registrationDecision({ isOnBizApp: null, platformType: null }).message));
  check("explicitly not on the business app -> register allowed", registrationDecision({ isOnBizApp: false, platformType: "CLOUD_API" }).action === "register");
  check("cloud-only registration requires an explicit confirmation", cloudOnlyConfirmationMissing(true) === null && !!cloudOnlyConfirmationMissing(false) && !!cloudOnlyConfirmationMissing(undefined));
  check("coexistence messages do not include tokens", !JSON.stringify(registrationDecision({ isOnBizApp: true, platformType: null })).includes("EAA"));
  const goodCode = "A".repeat(40);
  const accepted = validateCoexistenceCode({ event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", code: goodCode, wabaId: "123456789012345", phoneNumberId: "987654321098765" });
  check("coexistence finish event is accepted", accepted.ok === true && accepted.wabaId === "123456789012345");
  check("standard Embedded Signup finish is rejected", validateCoexistenceCode({ event: "FINISH", code: goodCode, wabaId: "123456789012345" }).ok === false);
  check("missing authorization code is rejected", validateCoexistenceCode({ event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", wabaId: "123456789012345" }).ok === false);
  check("coexistence finish without a business account is rejected", validateCoexistenceCode({ event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", code: goodCode, wabaId: "" }).ok === false);
  const sampleToken = "EAA" + "B".repeat(40);
  check("a JSON business token is accepted", readBusinessToken({ access_token: sampleToken }) === sampleToken);
  check("a form-encoded business token is accepted", readBusinessToken("access_token=" + sampleToken + "&token_type=bearer") === sampleToken);
  check("an HTML or plain Facebook response is not used as a token", readBusinessToken("<html>not json</html>") === null && readBusinessToken("Facebook sent a non-JSON message") === null && readBusinessToken({ error: { message: "bad" } }) === null);
  const onlyReady = { id: "222222222222222", display: "+1 555", verifiedName: "Shop", isOnBizApp: true, platformType: "CLOUD_API" };
  const notReady = { id: "333333333333333", display: "+1 444", verifiedName: "Shop", isOnBizApp: true, platformType: "NOT_APPLICABLE" };
  check("only a verified coexistence number is chosen", chooseCoexistenceNumber([notReady, onlyReady], null).id === onlyReady.id);
  check("a number that still needs registration is not chosen", chooseCoexistenceNumber([notReady], null).ok === false);
  check("a preferred number that is not in coexistence is refused", chooseCoexistenceNumber([onlyReady, notReady], notReady.id).ok === false);
  check("signup setup names missing public ids", coexistenceSetupMissing({ appId: "", configId: "", appSecret: "", graphApiVersion: "v26.0" }).includes("META_APP_ID") && coexistenceSetupMissing({ appId: "123456789012345", configId: "555555555555555", appSecret: "abc", graphApiVersion: "v26.0" }).length === 0);
  const leaked = "failed client_secret=abcsecret123&code=AUTHCODE1234567890 token EAAFAKE_TOKEN_VALUE_1234567890";
  const cleaned = redactSecrets(leaked, ["abcsecret123", "AUTHCODE1234567890", "EAAFAKE_TOKEN_VALUE_1234567890"]);
  check("signup errors redact the secret, code, and token", !cleaned.includes("abcsecret123") && !cleaned.includes("AUTHCODE1234567890") && !cleaned.includes("EAAFAKE"));
  const allText = JSON.stringify(validateMetaConfig({ ...good, accessToken: "Bearer SUPERSECRETVALUE" + "E".repeat(40), appSecret: "NOTHEX-SECRET-VALUE" }));
  check("messages never contain the secret values themselves", !allText.includes("SUPERSECRETVALUE") && !allText.includes("NOTHEX-SECRET-VALUE"));
  check("default Graph version is v26.0", config.meta.graphApiVersion === "v26.0");
  const validPhone = validateRegistrationPhone("91", "98765 43210");
  check("valid country code and phone are accepted", validPhone.ok === true && validPhone.e164 === "919876543210");
  check("invalid phone is rejected without a Meta call", validateRegistrationPhone("91", "12345").ok === false && validateRegistrationPhone("", "").ok === false);
  check("credential fields are rejected locally", !!credentialProblem("", "x") && !!credentialProblem("123", "E".repeat(30)) && credentialProblem("123456789012345", "E".repeat(30)) === null);
  check("a token pasted with line breaks is accepted after whitespace is removed", credentialProblem("123456789012345", "Bearer " + "E".repeat(15) + "\n" + "E".repeat(15)) === null);
  check("Meta's one-hour OTP wait is recognized and not shortened", otpWaitRequested(136024, "Request code failed: Our servers are temporarily unavailable. Please wait for 1 hour before trying again.") && Date.parse(otpWaitUntil("Please wait for 1 hour before trying again.", Date.parse("2026-10-25T00:00:00.000Z"))) === Date.parse("2026-10-25T01:00:00.000Z"));
  check("OTP and PIN must be 6 digits", !!otpCodeProblem("12ab") && !!pinProblem("12345") && otpCodeProblem("123456") === null && pinProblem("654321") === null);
  const steps = coexistenceSetupSteps(["META_APP_ID", "META_EMBEDDED_SIGNUP_CONFIG_ID"]);
  check("missing coexistence settings name the Meta dashboard page", steps.length === 2 && /App settings > Basic/.test(steps[0]) && /Facebook Login for Business/.test(steps[1]) && /does not mean Meta has approved coexistence/.test(steps[1]));

  say("\n6. Safe-send allowlist");
  check("empty list allows everyone", sendBlockedReason("919841012345", []) === null);
  check("listed number allowed (any formatting)", sendBlockedReason("919841012345", ["919841012345"]) === null && sendBlockedReason("+91 98410 12345", ["919841012345"]) === null);
  check("unlisted number blocked", !!sendBlockedReason("919000000000", ["919841012345"]));

  say("\n7. Rate limiter");
  let t = 1_000_000;
  const lim = rateLimit(3, { now: () => t });
  const hit = () => { const res = mkRes(); let n = false; lim({ ip: "9.9.9.9" }, res, () => (n = true)); return { n, res }; };
  const seq = [hit(), hit(), hit(), hit()];
  check("first 3 requests pass, the 4th gets 429", seq[0].n && seq[1].n && seq[2].n && !seq[3].n && seq[3].res.code === 429);
  t += 61_000;
  check("allowed again after the window", hit().n);
  const other = (() => { const res = mkRes(); let n = false; lim({ ip: "8.8.8.8" }, res, () => (n = true)); return n; })();
  check("another IP has its own counter", other);

  say("\n8. CORS");
  config.corsOrigins.length = 0; config.corsOrigins.push("https://crm.example.com");
  check("development: localhost and file:// allowed", isAllowedOrigin("http://localhost:8080") && isAllowedOrigin("null") && isAllowedOrigin(undefined));
  config.nodeEnv = "production";
  check("production: localhost and file:// are NOT allowed", !isAllowedOrigin("http://localhost:8080") && !isAllowedOrigin("null"));
  check("production: only listed origins; no-Origin (Meta webhook) still allowed", isAllowedOrigin("https://crm.example.com/") && !isAllowedOrigin("https://evil.example") && isAllowedOrigin(undefined));
  const savedPublic = config.publicBaseUrl;
  config.publicBaseUrl = "https://crm.example.dev";
  check("the PUBLIC_BASE_URL origin is allowed", isAllowedOrigin("https://crm.example.dev") && !isAllowedOrigin("https://evil.example"));
  config.publicBaseUrl = savedPublic;
  config.nodeEnv = "development";

  say("\n9. Database migrations (real SQLite file)");
  const dbFile = path.join(tmp, "mig.db");
  const old = new DatabaseSync(dbFile);
  old.exec("CREATE TABLE contacts (id TEXT PRIMARY KEY, wa_id TEXT UNIQUE NOT NULL, name TEXT); INSERT INTO contacts VALUES ('c1','919841012345','Ramesh');");
  old.exec("CREATE TABLE messages (id TEXT PRIMARY KEY, body TEXT); INSERT INTO messages VALUES ('m1','hello'),('m2','world');");
  const r = runMigrations(old, dbFile);
  check("pending migrations applied in order", r.applied.join(",") === MIGRATIONS.map((m: any) => m.version).join(","), JSON.stringify(r));
  check("a backup snapshot was written first (database had data)", !!r.backupFile && fs.existsSync(r.backupFile));
  const bak = new DatabaseSync(r.backupFile, { readOnly: true });
  check("the backup holds the original rows", (bak.prepare("SELECT COUNT(*) c FROM messages").get() as any).c === 2 && (bak.prepare("SELECT name FROM contacts").get() as any).name === "Ramesh");
  bak.close();
  check("existing data untouched", (old.prepare("SELECT COUNT(*) c FROM messages").get() as any).c === 2 && (old.prepare("SELECT name FROM contacts WHERE id='c1'").get() as any).name === "Ramesh");
  check("new tables exist", !!old.prepare("SELECT 1 x FROM sqlite_master WHERE name='users'").get() && !!old.prepare("SELECT 1 x FROM sqlite_master WHERE name='call_events'").get());
  const r2 = runMigrations(old, dbFile);
  check("running again does nothing (idempotent, no extra backup)", r2.applied.length === 0 && r2.backupFile === null);
  const fresh = new DatabaseSync(path.join(tmp, "fresh.db"));
  const r3 = runMigrations(fresh, path.join(tmp, "fresh.db"));
  check("brand-new empty database migrates without a backup", r3.applied.length === MIGRATIONS.length && r3.backupFile === null);
  const broken = new DatabaseSync(path.join(tmp, "broken.db"));
  let threw = false;
  try { runMigrations(broken, path.join(tmp, "broken.db"), [{ version: 1, name: "bad", sql: "CREATE TABLE ok_t (a TEXT); THIS IS NOT SQL;" }]); } catch { threw = true; }
  check("a failing migration is rolled back completely", threw && !broken.prepare("SELECT 1 x FROM sqlite_master WHERE name='ok_t'").get() && (broken.prepare("SELECT COUNT(*) c FROM schema_migrations").get() as any).c === 0);

  say("\n10. Meta token selection (no network)");
  const { chooseActiveToken, tokenShapeProblem } = require("../src/utils/metaAuth");
  const { friendlyMetaError } = require("../src/utils/metaErrors");
  const acceptedToken = { ok: true, code: null, subcode: null, message: "Meta accepted this access token.", type: "SYSTEM_USER", appMatches: true, scopesChecked: true, missingScopes: [] };
  const expired = { ok: false, code: 190, subcode: 463, message: "Session has expired", type: null, appMatches: null, scopesChecked: false, missingScopes: [] };
  const kept = chooseActiveToken({ env: expired, stored: acceptedToken, storedOrigin: "coexistence" });
  check("expired env token does not replace a valid coexistence token", kept.use === "stored" && /coexistence business token/.test(kept.reason), kept.reason);
  const envWins = chooseActiveToken({ env: acceptedToken, stored: acceptedToken, storedOrigin: "coexistence" });
  check("a token Meta still accepts in .env stays the active token", envWins.use === "env");
  const rejected = chooseActiveToken({ env: expired, stored: null, storedOrigin: null });
  check("a rejected token with nothing saved is not treated as active", rejected.use === "none");
  const shape = tokenShapeProblem("Bearer EAASECRETTOKENVALUE12345678901234567890");
  check("a Bearer prefix is rejected without including the token", !!shape && !shape.includes("EAASECRET"));
  const expiredText = friendlyMetaError(190, "Session has expired on Friday", 463);
  check("error 190 subcode 463 keeps the System User and Embedded Signup tokens distinct", /subcode 463/.test(expiredText) && /not interchangeable/.test(expiredText) && /Session has expired on Friday/.test(expiredText));

  say(`\n${pass} passed, ${fail} failed`);
  if (fail) { say("Failed: " + failures.join("; ")); process.exit(1); }
  process.exit(0);
})().catch((e) => { process.stdout.write("TEST CRASH: " + (e?.stack || e) + "\n"); process.exit(2); });
