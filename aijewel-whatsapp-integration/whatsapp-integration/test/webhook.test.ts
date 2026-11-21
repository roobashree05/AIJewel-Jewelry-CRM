/**
 * Offline logic test for the Meta WhatsApp integration.
 *
 * Runs the REAL webhook handler, send route, repository and SQLite file. Only the network-facing
 * packages (express, axios, socket.io, dotenv, baileys...) are replaced by tiny stand-ins, and Meta's Graph API
 * is simulated — so this proves OUR logic, NOT that your Meta account works.
 * Real-world check with real credentials: `npm run check:meta` and the manual steps in WHATSAPP_META_SETUP.md.
 *
 * Run:  npm run test:webhook
 */
import path from "path";
import os from "os";
import fs from "fs";
import crypto from "crypto";
const Module = require("module");

// ── environment (fake values, nothing real) ─────────────────────────────
const TOKEN = "EAAFAKE_ACCESS_TOKEN_1234567890";
const SECRET = "fake_app_secret_abcdef";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aijewel-test-"));
Object.assign(process.env, {
  DATABASE_FILE: path.join(tmp, "test.db"),
  WHATSAPP_PROVIDER: "meta",
  META_WABA_ID: "111111111111111",
  META_PHONE_NUMBER_ID: "222222222222222",
  META_ACCESS_TOKEN: TOKEN,
  META_APP_SECRET: SECRET,
  META_GRAPH_API_VERSION: "v21.0",
  META_WEBHOOK_VERIFY_TOKEN: "verify-me",
  PUBLIC_BASE_URL: "https://crm.example.com/",
});

// ── stand-ins for packages that need network / native code ──────────────
const emitted: { event: string; payload: any }[] = [];
const graphCalls: { url: string; headers: any; body: any }[] = [];
let graphHandler: (body: any) => any = () => ({ data: { messages: [{ id: "wamid.DEFAULT" }] } });
const generic: any = new Proxy(function () {}, { get: (_t, p) => (p === "then" ? undefined : generic), apply: () => generic, construct: () => generic });
const stubs: Record<string, any> = {
  dotenv: { config() {} },
  express: Object.assign(() => ({}), {
    Router() {
      const routes: { method: string; path: string; handlers: Function[] }[] = [];
      const add = (method: string) => (p: string, ...handlers: Function[]) => { routes.push({ method, path: p, handlers }); };
      return { routes, get: add("get"), post: add("post"), put: add("put"), delete: add("delete") };
    },
    json: () => () => {},
  }),
  axios: {
    create: (opts: any) => ({
      post: async (p: string, body: any) => {
        graphCalls.push({ url: (opts.baseURL || "") + p, headers: opts.headers, body });
        const out = graphHandler(body);
        if (out instanceof Error) throw out;
        return out;
      },
      get: async () => ({ data: {} }),
    }),
    post: async () => ({ data: {} }),
  },
  "socket.io": { Server: class { on() {} use() {} emit(e: string, p: any) { emitted.push({ event: e, payload: p }); } } },
  "libphonenumber-js": { parsePhoneNumberFromString: () => null },
  uuid: { v4: () => crypto.randomUUID() },
};
const origResolve = Module._resolveFilename;
const origLoad = Module._load;
Module._load = function (request: string, parent: any, isMain: boolean) {
  if (stubs[request]) return stubs[request];
  if (["@whiskeysockets/baileys", "qrcode", "pino", "@hapi/boom"].includes(request)) return generic;
  return origLoad.call(this, request, parent, isMain);
};
void origResolve;

// capture console so we can prove no secret is ever logged
const logs: string[] = [];
for (const k of ["log", "warn", "error"] as const) {
  const orig = (console as any)[k].bind(console);
  (console as any)[k] = (...a: any[]) => { logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); void orig; };
}
const say = (s: string) => process.stdout.write(s + "\n");

// ── load the real code ─────────────────────────────────────────────────
const { Repo } = require("../src/db/repo");
const { db } = require("../src/db/db");
const { whatsappWebhookRouter } = require("../src/webhooks/whatsapp.webhook");
const { messagesRouter } = require("../src/routes/conversations.routes");
const { applyStoredConfig } = require("../src/connection/state");
const { initRealtime } = require("../src/realtime/socket");
initRealtime({}); // uses the Socket.IO stand-in above, so emitted events are captured
const { config, webhookUrl } = require("../src/config");
const { isAllowedOrigin } = require("../src/utils/cors");

function handlerFor(router: any, method: string) {
  const r = router.routes.find((x: any) => x.method === method && x.path === "/");
  return r.handlers[r.handlers.length - 1] as Function;
}
function makeRes() {
  const r: any = { code: 200, body: undefined };
  r.status = (c: number) => { r.code = c; return r; };
  r.sendStatus = (c: number) => { r.code = c; return r; };
  r.send = (b: any) => { r.body = b; return r; };
  r.json = (b: any) => { r.body = b; return r; };
  return r;
}
const sign = (raw: Buffer, secret = SECRET) => "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
async function webhookGet(query: any) { const res = makeRes(); await handlerFor(whatsappWebhookRouter, "get")({ query }, res); return res; }
async function webhookPost(payload: any, opts: { sig?: string | null; secret?: string } = {}) {
  const raw = Buffer.from(JSON.stringify(payload));
  const sig = opts.sig === undefined ? sign(raw, opts.secret) : opts.sig;
  const req: any = { body: payload, rawBody: raw, header: (n: string) => (n.toLowerCase() === "x-hub-signature-256" ? sig || undefined : undefined) };
  const res = makeRes();
  await handlerFor(whatsappWebhookRouter, "post")(req, res);
  return res;
}
async function sendMsg(conversationId: any, body: any) {
  const res = makeRes();
  await handlerFor(messagesRouter, "post")({ body: { conversationId, body }, header: () => undefined, ip: "127.0.0.1" }, res);
  return res;
}
const PNID = process.env.META_PHONE_NUMBER_ID;
const inboundPayload = (id: string, from: string, text: string, ts = Math.floor(Date.now() / 1000) - 30) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNID }, contacts: [{ profile: { name: "Priya" }, wa_id: from }], messages: [{ from, id, timestamp: String(ts), type: "text", text: { body: text } }] } }] }],
});
const statusPayload = (id: string, status: string, errors?: any[]) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNID }, statuses: [{ id, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: "919841012345", ...(errors ? { errors } : {}) }] } }] }],
});

// ── tiny test runner ──────────────────────────────────────────────────
let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) { pass++; say(`  PASS  ${name}`); } else { fail++; failures.push(name); say(`  FAIL  ${name} ${detail}`); }
}
const countMsgs = (wamid: string) => (db.prepare("SELECT COUNT(*) c FROM messages WHERE provider_message_id = ?").get(wamid) as any).c;

(async () => {
  Repo.setSetting("wa_mode", "cloud");

  say("\n1. Webhook verification (GET)");
  let r = await webhookGet({ "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "CHALLENGE_123" });
  check("correct token returns the challenge with 200", r.code === 200 && r.body === "CHALLENGE_123");
  r = await webhookGet({ "hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "x" });
  check("wrong token is rejected with 403", r.code === 403);
  r = await webhookGet({ "hub.mode": "subscribe", "hub.verify_token": "verify-me" });
  check("missing challenge is rejected", r.code === 403);
  r = await webhookGet({ "hub.mode": "unsubscribe", "hub.verify_token": "verify-me", "hub.challenge": "x" });
  check("wrong mode is rejected", r.code === 403);

  say("\n2. Signature verification (POST)");
  const p0 = inboundPayload("wamid.SIG1", "919841012345", "hello");
  r = await webhookPost(p0, { sig: null });
  check("no signature header -> 401", r.code === 401);
  r = await webhookPost(p0, { secret: "not-the-secret" });
  check("signature made with a wrong secret -> 401", r.code === 401);
  r = await webhookPost(p0, { sig: "sha256=abc" });
  check("malformed/short signature -> 401", r.code === 401);
  check("nothing saved for rejected requests", countMsgs("wamid.SIG1") === 0);
  r = await webhookPost(p0);
  check("valid signature -> 200", r.code === 200);

  say("\n3. Incoming customer message");
  const contact = Repo.findContact("919841012345");
  const convo = Repo.findOrCreateConversation(contact.id);
  const msgs = Repo.listMessages(convo.id);
  check("customer + conversation created from the phone number", !!contact && contact.name === "Priya");
  check("message stored once with direction=inbound, wamid, RECEIVED", msgs.length === 1 && msgs[0].direction === "inbound" && msgs[0].provider_message_id === "wamid.SIG1" && msgs[0].status === "RECEIVED" && msgs[0].body === "hello");
  const storedAt = Date.parse(msgs[0].created_at.replace(" ", "T") + "Z");
  check("Meta's own timestamp (30s ago) is stored, not the receive time", Math.abs(Date.now() - 30000 - storedAt) < 15000, msgs[0].created_at);
  const ev = emitted.find((e) => e.event === "message:new" && e.payload.message?.provider_message_id === "wamid.SIG1");
  check("real-time 'message:new' pushed to the CRM", !!ev && ev.payload.conversationId === convo.id && ev.payload.unread === 1);

  say("\n4. Duplicate-webhook protection");
  await webhookPost(p0); await webhookPost(p0);
  check("same wamid delivered 3 times -> still ONE row", countMsgs("wamid.SIG1") === 1);
  let threw = false;
  try { db.prepare("INSERT INTO messages (id, conversation_id, provider_message_id, direction, body, status) VALUES ('dup-x', ?, 'wamid.SIG1', 'inbound', 'dup', 'RECEIVED')").run(convo.id); } catch { threw = true; }
  check("database itself refuses a second row with the same wamid (unique index)", threw);
  r = await webhookPost({ object: "page", entry: [] });
  check("non-WhatsApp event acknowledged and ignored", r.code === 200);
  const other = inboundPayload("wamid.OTHER", "919800000000", "wrong number");
  (other.entry[0].changes[0].value.metadata as any).phone_number_id = "999";
  await webhookPost(other);
  check("event for a different phone_number_id is ignored", countMsgs("wamid.OTHER") === 0);

  say("\n5. Outgoing message through the Meta Graph API");
  graphCalls.length = 0;
  graphHandler = () => ({ data: { messages: [{ id: "wamid.OUT1" }] } });
  let s = await sendMsg(convo.id, "Hi Priya, your order is ready");
  const sentCall = graphCalls[0];
  check("POST goes to graph.facebook.com/<version>/<PHONE_NUMBER_ID>/messages", sentCall && sentCall.url === `https://graph.facebook.com/v21.0/${PNID}/messages`, sentCall?.url);
  check("payload is a WhatsApp text message to the customer's number", sentCall.body.messaging_product === "whatsapp" && sentCall.body.to === "919841012345" && sentCall.body.type === "text" && sentCall.body.text.body === "Hi Priya, your order is ready");
  check("access token is sent only in the Authorization header", sentCall.headers.Authorization === `Bearer ${TOKEN}` && !JSON.stringify(sentCall.body).includes(TOKEN));
  check("stored as outbound, status SENT (not delivered), with the wamid", s.code === 201 && s.body.status === "SENT" && s.body.provider_message_id === "wamid.OUT1" && s.body.direction === "outbound");

  say("\n6. Delivery / read / failed status webhooks");
  await webhookPost(statusPayload("wamid.OUT1", "sent"));
  check("'sent' does not change a SENT message", Repo.findMessageByProviderId("wamid.OUT1").status === "SENT");
  await webhookPost(statusPayload("wamid.OUT1", "delivered"));
  check("delivered -> DELIVERED", Repo.findMessageByProviderId("wamid.OUT1").status === "DELIVERED");
  check("real-time 'message:status' pushed", emitted.some((e) => e.event === "message:status" && e.payload.providerMessageId === "wamid.OUT1" && e.payload.status === "DELIVERED"));
  await webhookPost(statusPayload("wamid.OUT1", "read"));
  check("read -> READ", Repo.findMessageByProviderId("wamid.OUT1").status === "READ");
  await webhookPost(statusPayload("wamid.OUT1", "delivered"));
  check("late 'delivered' never downgrades READ", Repo.findMessageByProviderId("wamid.OUT1").status === "READ");
  await webhookPost(statusPayload("wamid.OUT1", "failed", [{ code: 131026, title: "x" }]));
  check("'failed' never overwrites a READ message", Repo.findMessageByProviderId("wamid.OUT1").status === "READ");

  graphHandler = () => ({ data: { messages: [{ id: "wamid.OUT2" }] } });
  await sendMsg(convo.id, "second message");
  await webhookPost(statusPayload("wamid.OUT2", "failed", [{ code: 131047, title: "Re-engagement message", message: "Re-engagement message" }]));
  const failedRow = Repo.findMessageByProviderId("wamid.OUT2");
  check("failed status -> FAILED and the reason is saved in the database", failedRow.status === "FAILED" && /24 hours/.test(failedRow.error || ""), failedRow.error);
  check("failure reason pushed to the CRM in real time", emitted.some((e) => e.event === "message:status" && e.payload.providerMessageId === "wamid.OUT2" && e.payload.status === "FAILED" && /24 hours/.test(e.payload.error || "")));

  say("\n7. Status arriving BEFORE the send request finishes saving (race)");
  graphHandler = () => {
    // Meta sends the webhook while our own request is still awaiting the Graph response.
    webhookPost(statusPayload("wamid.RACE", "delivered"));
    return { data: { messages: [{ id: "wamid.RACE" }] } };
  };
  s = await sendMsg(convo.id, "race message");
  check("early 'delivered' is parked, then applied once the message is saved", s.code === 201 && s.body.status === "DELIVERED" && Repo.findMessageByProviderId("wamid.RACE").status === "DELIVERED", JSON.stringify(s.body));
  check("parked status is cleaned up", Repo.takeStashedStatuses("wamid.RACE").length === 0);

  say("\n8. Send errors");
  const metaErr = (code: number, message: string) => Object.assign(new Error("Request failed with status code 400"), { response: { data: { error: { message, code } } } });
  graphHandler = () => metaErr(131047, "Re-engagement message");
  s = await sendMsg(convo.id, "after 24h");
  check("24-hour-window error -> 502, saved as FAILED with a clear reason", s.code === 502 && s.body.message.status === "FAILED" && /24 hours/.test(s.body.error), s.body?.error);
  check("failed message is persisted with its error", Repo.listMessages(convo.id).some((m: any) => m.status === "FAILED" && /24 hours/.test(m.error || "") && !m.provider_message_id));
  graphHandler = () => metaErr(190, "Error validating access token: Session has expired");
  s = await sendMsg(convo.id, "expired token");
  check("expired token -> FAILED with actionable text", s.code === 502 && /META_ACCESS_TOKEN/.test(s.body.error));
  graphHandler = () => new Error("connect ETIMEDOUT");
  s = await sendMsg(convo.id, "network down");
  check("network failure -> FAILED (never shown as sent)", s.code === 502 && s.body.message.status === "FAILED");
  graphHandler = () => ({ data: {} });
  s = await sendMsg(convo.id, "no id returned");
  check("Graph reply without a message id -> FAILED (cannot be tracked)", s.code === 502 && s.body.message.status === "FAILED");

  say("\n9. Validation");
  check("empty message rejected (400)", (await sendMsg(convo.id, "   ")).code === 400);
  check("missing conversationId rejected (400)", (await sendMsg(undefined, "hi")).code === 400);
  check("unknown conversation rejected (404)", (await sendMsg("does-not-exist", "hi")).code === 404);
  check("message over 4096 characters rejected (400)", (await sendMsg(convo.id, "x".repeat(4097))).code === 400);
  const before = graphCalls.length;
  await sendMsg(convo.id, "x".repeat(4097));
  check("rejected messages never reach Meta", graphCalls.length === before);

  say("\n10. Demo mode is clearly separate");
  Repo.setSetting("wa_mode", "mock");
  const beforeDemo = graphCalls.length;
  s = await sendMsg(convo.id, "demo only");
  check("demo mode stores status DEMO (never SENT/DELIVERED) and makes no Graph call", s.code === 201 && s.body.status === "DEMO" && graphCalls.length === beforeDemo);
  Repo.setSetting("wa_mode", "cloud");

  say("\n11. Configuration");
  check("webhook URL is built from PUBLIC_BASE_URL", webhookUrl() === "https://crm.example.com/api/webhook/whatsapp", webhookUrl());
  Repo.setSetting("meta_access_token", "OLD_TOKEN_FROM_DATABASE");
  applyStoredConfig();
  check(".env token wins over an old token saved in the database", config.meta.accessToken === TOKEN);
  check("localhost is an allowed browser origin; a random site is not", isAllowedOrigin("http://localhost:8080") && !isAllowedOrigin("https://evil.example"));
  process.env.CORS_ORIGINS = "";
  config.corsOrigins.push("https://crm.example.com");
  check("origins listed in CORS_ORIGINS are allowed", isAllowedOrigin("https://crm.example.com/"));

  // ── Added in the hardening update: template sending, safe-send guard, call events, call status, read receipts ──
  const { callsRouter } = require("../src/routes/calls.routes");
  const { conversationsRouter } = require("../src/routes/conversations.routes");
  const at = (router: any, method: string, p: string) => router.routes.find((x: any) => x.method === method && x.path === p).handlers.slice(-1)[0] as Function;
  const waOf = (Repo.getConversation(convo.id) as any).contact_wa_id as string;
  const callApi = async (fn: Function, req: any) => { const res = makeRes(); await fn({ header: () => undefined, ip: "127.0.0.1", params: {}, body: {}, ...req }, res); return res; };

  say("\n13. Template messages (needed after the 24-hour window)");
  Repo.setSetting("wa_mode", "cloud");
  graphHandler = () => ({ data: { messages: [{ id: "wamid.TPL1" }] } });
  let n0 = graphCalls.length;
  let t = await callApi(at(messagesRouter, "post", "/template"), { body: { conversationId: convo.id, templateName: "order_update", languageCode: "en_US", params: ["Priya", "A-1042"] } });
  const tplCall = graphCalls[graphCalls.length - 1];
  check("approved template is sent: 201, stored as outbound SENT with the wamid", t.code === 201 && t.body.status === "SENT" && t.body.provider_message_id === "wamid.TPL1" && t.body.direction === "outbound", JSON.stringify(t.body));
  check("Graph payload is a template message with name, language and body parameters", graphCalls.length === n0 + 1 && tplCall.body.type === "template" && tplCall.body.template.name === "order_update" && tplCall.body.template.language.code === "en_US" && tplCall.body.template.components[0].parameters.length === 2, JSON.stringify(tplCall?.body));
  check("template delivery status webhooks still update it", (await webhookPost(statusPayload("wamid.TPL1", "delivered"))).code === 200 && Repo.findMessageByProviderId("wamid.TPL1").status === "DELIVERED");
  n0 = graphCalls.length;
  check("template name with spaces/capitals rejected (400), nothing sent", (await callApi(at(messagesRouter, "post", "/template"), { body: { conversationId: convo.id, templateName: "Bad Name" } })).code === 400 && graphCalls.length === n0);
  check("missing template name rejected (400)", (await callApi(at(messagesRouter, "post", "/template"), { body: { conversationId: convo.id } })).code === 400);
  check("unknown conversation rejected (404)", (await callApi(at(messagesRouter, "post", "/template"), { body: { conversationId: "nope", templateName: "order_update" } })).code === 404);
  check("bad language code rejected (400)", (await callApi(at(messagesRouter, "post", "/template"), { body: { conversationId: convo.id, templateName: "order_update", languageCode: "english!" } })).code === 400);
  graphHandler = () => Object.assign(new Error("Request failed with status code 400"), { response: { data: { error: { message: "Template name does not exist", code: 132001 } } } });
  t = await callApi(at(messagesRouter, "post", "/template"), { body: { conversationId: convo.id, templateName: "not_approved_yet" } });
  check("template Meta rejects -> 502 and saved as FAILED with the reason", t.code === 502 && t.body.message.status === "FAILED" && /does not exist/.test(t.body.error), JSON.stringify(t.body));
  Repo.setSetting("wa_mode", "mock");
  n0 = graphCalls.length;
  t = await callApi(at(messagesRouter, "post", "/template"), { body: { conversationId: convo.id, templateName: "order_update" } });
  check("demo mode: template stored as DEMO and no Graph call", t.code === 201 && t.body.status === "DEMO" && graphCalls.length === n0);
  Repo.setSetting("wa_mode", "cloud");

  say("\n14. Safe-send allowlist (SEND_ALLOWLIST)");
  graphHandler = () => ({ data: { messages: [{ id: "wamid.ALLOW1" }] } });
  config.sendAllowlist = ["919000000001"]; // not the test customer
  n0 = graphCalls.length;
  const stored0 = Repo.listMessages(convo.id).length;
  t = await sendMsg(convo.id, "should be blocked");
  check("send to a number not on the list -> 403, nothing sent, nothing stored", t.code === 403 && /SEND_ALLOWLIST/.test(t.body.error) && graphCalls.length === n0 && Repo.listMessages(convo.id).length === stored0, JSON.stringify(t.body));
  t = await callApi(at(messagesRouter, "post", "/template"), { body: { conversationId: convo.id, templateName: "order_update" } });
  check("template to a number not on the list -> 403, nothing sent", t.code === 403 && graphCalls.length === n0);
  t = await callApi(at(callsRouter, "post", "/"), { body: { conversationId: convo.id, type: "video_fallback" } });
  check("call / video link to a number not on the list -> 403, nothing sent", t.code === 403 && graphCalls.length === n0);
  config.sendAllowlist = [waOf];
  t = await sendMsg(convo.id, "allowed now");
  check("number on the list is allowed", t.code === 201 && t.body.provider_message_id === "wamid.ALLOW1");
  config.sendAllowlist = [];

  say("\n15. Call webhook events are stored");
  const callPayload = { object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "calls", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNID }, calls: [{ id: "wacid.TEST1", event: "connect", from: waOf }] } }] }] };
  const evBefore = Repo.listCallEvents().length;
  t = await webhookPost(callPayload);
  const ce = Repo.listCallEvents()[0];
  check("call event acknowledged (200) and saved exactly as received", t.code === 200 && Repo.listCallEvents().length === evBefore + 1 && ce.provider_call_id === "wacid.TEST1" && ce.event === "connect" && JSON.parse(ce.payload).from === waOf);
  check("call event pushed to the CRM in real time", emitted.some((e) => e.event === "call:event" && e.payload.id === "wacid.TEST1"));
  check("unsigned call event rejected and not saved", (await webhookPost(callPayload, { sig: null })).code === 401 && Repo.listCallEvents().length === evBefore + 1);

  say("\n16. Call status updates are validated");
  const call = Repo.createCall(convo.id, "voice", "business_initiated");
  const statusAt = at(callsRouter, "post", "/:id/status");
  check("invalid status rejected (400)", (await callApi(statusAt, { params: { id: call.id }, body: { status: "BANANA" } })).code === 400);
  check("unknown call id rejected (404)", (await callApi(statusAt, { params: { id: "nope" }, body: { status: "ENDED" } })).code === 404);
  t = await callApi(statusAt, { params: { id: call.id }, body: { status: "ENDED", durationSeconds: 42.9 } });
  check("valid update accepted and duration stored as whole seconds", t.code === 200 && t.body.status === "ENDED" && t.body.duration_seconds === 42, JSON.stringify(t.body));
  Repo.setCallProviderId(call.id, "wacid.LINK");
  check("provider call id can be linked to the call row", Repo.listCalls().find((c: any) => c.id === call.id)?.provider_call_id === "wacid.LINK");

  say("\n17. Read receipts are opt-in");
  const rr = Repo.addMessage(convo.id, "inbound", "read me", "wamid.READ1", "RECEIVED");
  void rr;
  graphHandler = () => ({ data: { success: true } });
  n0 = graphCalls.length;
  await callApi(at(conversationsRouter, "post", "/:id/read"), { params: { id: convo.id } });
  check("default: opening a chat sends NO read receipt to the customer", graphCalls.length === n0);
  config.sendReadReceipts = true;
  await callApi(at(conversationsRouter, "post", "/:id/read"), { params: { id: convo.id } });
  const rcpt = graphCalls[graphCalls.length - 1];
  check("opt-in on: receipt sent for the latest real wamid", graphCalls.length === n0 + 1 && rcpt.body.status === "read" && rcpt.body.message_id === "wamid.READ1", JSON.stringify(rcpt?.body));
  config.sendReadReceipts = false;

  say("\n19. Coexistence webhooks (business app echoes and history) — no Meta calls");
  const echoFrom = "15550783881";
  const echoTo = "16505551234";
  const echoPayload = {
    object: "whatsapp_business_account",
    entry: [{ id: "1", changes: [{ field: "smb_message_echoes", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNID, display_phone_number: echoFrom }, message_echoes: [{ from: echoFrom, to: echoTo, id: "wamid.ECHO1", timestamp: String(Math.floor(Date.now() / 1000) - 20), type: "text", text: { body: "Sent from the Business app" } }] } }] }],
  };
  const graphBeforeEcho = graphCalls.length;
  t = await webhookPost(echoPayload);
  const echoContact = Repo.findContact(echoTo);
  const echoConvo = echoContact && Repo.findOrCreateConversation(echoContact.id);
  const echoRow = Repo.findMessageByProviderId("wamid.ECHO1");
  check("business-app echo is stored as outbound and makes no Graph call", t.code === 200 && echoRow && echoRow.direction === "outbound" && echoRow.body === "Sent from the Business app" && echoRow.status === "SENT" && graphCalls.length === graphBeforeEcho, JSON.stringify(echoRow));
  check("echo does not mark the chat unread", echoConvo && (Repo.getConversation(echoConvo.id) as any).unread_count === 0);
  await webhookPost(echoPayload);
  check("duplicate echo is stored once", countMsgs("wamid.ECHO1") === 1);
  const historyPayload = {
    object: "whatsapp_business_account",
    entry: [{ id: "1", changes: [{ field: "history", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNID, display_phone_number: echoFrom }, history: [{ metadata: { phase: 0, chunk_order: 1, progress: 55 }, threads: [{ id: echoTo, messages: [
      { from: echoFrom, id: "wamid.HISTOUT", timestamp: "1739230955", type: "text", text: { body: "Older reply" }, history_context: { status: "READ" } },
      { from: echoTo, id: "wamid.HISTIN", timestamp: "1739230970", type: "text", text: { body: "Thanks" }, history_context: { status: "READ" } },
      { from: echoFrom, id: "wamid.HISTMEDIA", timestamp: "1739230971", type: "media_placeholder", history_context: { status: "DELIVERED" } },
    ] }] }] } }] }],
  };
  const unreadBeforeHistory = (Repo.getConversation(echoConvo.id) as any).unread_count;
  t = await webhookPost(historyPayload);
  const histOut = Repo.findMessageByProviderId("wamid.HISTOUT");
  const histIn = Repo.findMessageByProviderId("wamid.HISTIN");
  const histMedia = Repo.findMessageByProviderId("wamid.HISTMEDIA");
  check("history stores business messages as outbound and customer messages as inbound", t.code === 200 && histOut.direction === "outbound" && histOut.status === "READ" && histIn.direction === "inbound" && histIn.body === "Thanks", JSON.stringify({ histOut, histIn }));
  check("history media placeholder is stored and does not increase unread", histMedia.body === "[media message]" && (Repo.getConversation(echoConvo.id) as any).unread_count === unreadBeforeHistory);
  const mediaFollow = {
    object: "whatsapp_business_account",
    entry: [{ id: "1", changes: [{ field: "history", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNID, display_phone_number: echoFrom }, messages: [{ from: echoFrom, to: echoTo, id: "wamid.HISTMEDIA", timestamp: "1739230971", type: "image", image: { caption: "Necklace photo" } }] } }] }],
  };
  t = await webhookPost(mediaFollow);
  check("later history media webhook fills the placeholder instead of a second row", t.code === 200 && countMsgs("wamid.HISTMEDIA") === 1 && Repo.findMessageByProviderId("wamid.HISTMEDIA").body === "Necklace photo");
  const declined = {
    object: "whatsapp_business_account",
    entry: [{ id: "1", changes: [{ field: "history", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNID }, history: [{ errors: [{ code: 2593109, title: "History sync is turned off by the business from the WhatsApp Business App", message: "History sync is turned off by the business from the WhatsApp Business App" }] }] } }] }],
  };
  t = await webhookPost(declined);
  check("declined history sync is acknowledged and recorded, with no extra message", t.code === 200 && Repo.getSetting("history_sync") === "declined" && countMsgs("wamid.HISTIN") === 1);
  const sync = {
    object: "whatsapp_business_account",
    entry: [{ id: "1", changes: [{ field: "smb_app_state_sync", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNID }, state_sync: [
      { type: "contact", action: "add", contact: { full_name: "Meera Jewels", phone_number: echoTo } },
      { type: "contact", action: "remove", contact: { phone_number: echoTo } },
    ] } }] }],
  };
  t = await webhookPost(sync);
  check("contact sync can set a name and a remove does not delete the contact", t.code === 200 && Repo.findContact(echoTo).name === "Meera Jewels");
  const acct = { object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "account_update", value: { messaging_product: "whatsapp", metadata: { phone_number_id: PNID }, event: "ACCOUNT_OFFBOARDED" } }] }] };
  check("account_update is acknowledged and does not delete chats", (await webhookPost(acct)).code === 200 && countMsgs("wamid.ECHO1") === 1);

  say("\n18. Secrets never appear in logs");
  const all = logs.join("\n");
  check("access token not in any log line", !all.includes(TOKEN));
  check("app secret not in any log line", !all.includes(SECRET));

  say(`\n${pass} passed, ${fail} failed`);
  if (fail) { say("Failed: " + failures.join("; ")); process.exit(1); }
  process.exit(0);
})().catch((e) => { process.stdout.write("TEST CRASH: " + (e?.stack || e) + "\n"); process.exit(2); });
