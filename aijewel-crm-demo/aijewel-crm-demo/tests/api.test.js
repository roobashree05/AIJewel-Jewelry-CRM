/* Offline test of js/api.js (the CRM <-> backend connection layer). Run:  node tests/api.test.js
   Loads the REAL api.js in a sandbox with a fake fetch/toast/Socket.IO. No browser or backend needed. */
const fs = require("fs");
const vm = require("vm");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log((ok ? "  PASS  " : "  FAIL  ") + name + (ok ? "" : "  -> " + d)); };

function makeSandbox({ token = "", fetchImpl }) {
  const toasts = [], fetchCalls = [], ioCalls = [];
  const ctx = {
    window: { AIJEWEL_API_BASE: "http://localhost:4000", AIJEWEL_API_TOKEN: token },
    sessionStorage: { getItem: () => null },
    toast: (m) => toasts.push(m),
    state: { view: "dashboard" },
    render: () => {},
    console, URLSearchParams, encodeURIComponent, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: async (url, opts) => { fetchCalls.push({ url, opts }); return fetchImpl(url, opts); },
    io: (url, o) => { ioCalls.push({ url, o }); return { on() {} }; },
  };
  ctx.window.window = ctx.window;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "api.js"), "utf8"), ctx);
  return { ctx, toasts, fetchCalls, ioCalls, run: (code) => vm.runInContext(code, ctx) };
}
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => { if (body === undefined) throw new Error("no body"); return body; } });

(async () => {
  console.log("1. Token header");
  let sb = makeSandbox({ fetchImpl: async () => resp(200, { ok: true }) });
  await sb.run('apiCall("/api/leads")');
  check("no token configured -> no Authorization header sent", !sb.fetchCalls[0].opts.headers.Authorization);
  check("Content-Type is still JSON", sb.fetchCalls[0].opts.headers["Content-Type"] === "application/json");
  sb = makeSandbox({ token: "abc.def.ghi", fetchImpl: async () => resp(200, {}) });
  await sb.run('apiCall("/api/leads")');
  check("token configured -> Bearer header sent", sb.fetchCalls[0].opts.headers.Authorization === "Bearer abc.def.ghi");
  await sb.run('apiCall("/api/messages", { method: "POST", body: "{}", headers: { "X-Test": "1" } })');
  const h = sb.fetchCalls[1].opts;
  check("caller's own headers are merged, method/body kept", h.method === "POST" && h.body === "{}" && h.headers["X-Test"] === "1" && h.headers.Authorization === "Bearer abc.def.ghi");

  console.log("\n2. Error handling");
  sb = makeSandbox({ fetchImpl: async () => resp(401, { error: "Sign-in required." }) });
  let r = await sb.run('apiCall("/api/leads")');
  check("401: backend's own message is kept", r.ok === false && r.status === 401 && r.error === "Sign-in required.");
  await sb.run('apiCall("/api/leads")');
  check("401: the user is told once (not on every call)", sb.toasts.length === 1, JSON.stringify(sb.toasts));
  sb = makeSandbox({ fetchImpl: async () => resp(429) });
  r = await sb.run('apiCall("/api/leads")');
  check("429 with no JSON body -> clear 'too many requests' text", /Too many requests/.test(r.error), r.error);
  sb = makeSandbox({ fetchImpl: async () => resp(500) });
  r = await sb.run('apiCall("/api/leads")');
  check("500 with an HTML/empty body -> readable text, not 'undefined'", /server had a problem/.test(r.error), r.error);
  sb = makeSandbox({ fetchImpl: async () => resp(403) });
  r = await sb.run('apiCall("/api/connection/status")');
  check("403 -> permission message", /permission/.test(r.error), r.error);
  sb = makeSandbox({ fetchImpl: async () => { throw new TypeError("Failed to fetch"); } });
  r = await sb.run('apiCall("/health")');
  check("network failure -> 'Backend unreachable' (same as before)", r.ok === false && r.status === 0 && r.error === "Backend unreachable");
  sb = makeSandbox({ fetchImpl: async () => resp(200, { fine: 1 }) });
  r = await sb.run('apiCall("/x")');
  check("success returns data untouched", r.ok && r.data.fine === 1 && !r.error);

  console.log("\n3. Backend.init with login required / not required");
  const health = (extra) => async (url) => (url.endsWith("/health") ? resp(200, Object.assign({ ok: true, provider: "mock" }, extra)) : resp(200, []));
  sb = makeSandbox({ fetchImpl: health({ authRequired: true }) });
  await sb.run("Backend.init()");
  check("login required + no token: stays in demo mode and says why", sb.run("Backend.isOnline()") === false && sb.toasts.some((t) => /requires sign-in/.test(t)), JSON.stringify(sb.toasts));
  check("...and makes no data calls without a token", sb.fetchCalls.every((c) => c.url.endsWith("/health")));
  sb = makeSandbox({ token: "t.o.k", fetchImpl: health({ authRequired: true }) });
  await sb.run("Backend.init()");
  check("login required + token: goes online and the socket carries the token", sb.run("Backend.isOnline()") === true && sb.ioCalls.length === 1 && sb.ioCalls[0].o.auth.token === "t.o.k");
  sb = makeSandbox({ fetchImpl: health({ authRequired: false }) });
  await sb.run("Backend.init()");
  check("login not required (local mode): works exactly as before", sb.run("Backend.isOnline()") === true && sb.toasts.every((t) => !/sign-in/.test(t)));

  console.log("\n4. WhatsApp connect calls");
  sb = makeSandbox({ fetchImpl: async () => resp(409, { error: "OTP was not requested and the number was not registered." }) });
  r = await sb.run('Backend.otpRequest({ countryCode:"91", phone:"9876543210", confirmCloudOnlyRegistration:false })');
  check("Send OTP posts the checkbox exactly as given and keeps the server error", r.ok === false && /was not registered/.test(r.error) && JSON.parse(sb.fetchCalls[0].opts.body).confirmCloudOnlyRegistration === false);
  sb = makeSandbox({ fetchImpl: async () => resp(400, { error: "The PIN must be exactly 6 digits. This is the Cloud API two-step verification PIN you choose. Entering it does not connect the number.", connected: false }) });
  r = await sb.run('Backend.otpVerify("123456","12345", false)');
  check("Verify surfaces the server PIN error and does not treat it as connected", r.ok === false && /does not connect/.test(r.error) && JSON.parse(sb.fetchCalls[0].opts.body).pin === "12345");
  sb = makeSandbox({ fetchImpl: async () => resp(200, { ok: true, saved: false, persisted: false, note: "not saved to disk" }) });
  r = await sb.run('Backend.cloudCredentials("123456789012345","E".repeat(40), false)');
  check("Save credentials returns the backend body without inventing persistence", r.ok === true && r.data.persisted === false && r.data.saved === false);

  console.log("\n5. Connection label");
  sb = makeSandbox({ fetchImpl: async () => resp(200, {}) });
  const unlinked = await sb.run(`Backend.online = true; Backend._conn = { mode: "qr", phase: "not_linked", qr: { status: "disconnected" }, cloud: { authenticated: true, connected: false }, inbound: { ready: false, missing: ["a linked phone"] } }; Backend.pageStatus()`);
  check("an unlinked QR session is not labeled Connected", !/^Connected/.test(unlinked) && /Not linked/.test(unlinked), unlinked);
  const linked = await sb.run(`Backend._conn = { mode: "cloud", phase: "connected", qr: { status: "disconnected" }, cloud: { authenticated: true, connected: true }, inbound: { ready: true, missing: [] } }; Backend.pageStatus()`);
  check("Connected is shown only after Cloud API reports the number connected", /^Connected — Official Cloud API number/.test(linked), linked);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("TEST CRASH", e); process.exit(2); });
