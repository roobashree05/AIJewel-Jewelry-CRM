/* Offline checks for the Embedded Signup pairing rules. Meta is not contacted. */
const fs = require("fs");
const vm = require("vm");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log((ok ? "  PASS  " : "  FAIL  ") + name + (ok ? "" : "  -> " + d)); };
const ctx = {
  window: { addEventListener() {} },
  document: { getElementById() { return null; }, body: { appendChild() {} } },
  URL,
  setTimeout() { return 0; },
  clearTimeout() {},
  fetch() { return Promise.resolve({ ok: false, json: async () => null }); },
};
ctx.window.window = ctx.window;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "coexistence.js"), "utf8"), ctx);
const decide = ctx.window.AIJewelCoexistence.decide;
const FINISH = "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING";

const codeOnly = decide({ code: "", event: "", wabaId: "", phoneNumberId: "" }, { type: "code", code: "A".repeat(30) });
check("an authorization code alone does not exchange", codeOnly.action === "wait" && codeOnly.state.code.length === 30);
const both = decide(codeOnly.state, { type: "session", event: FINISH, wabaId: "123456789012345", phoneNumberId: "987654321098765" });
check("code plus the coexistence finish event can be exchanged", both.action === "exchange" && both.state.event === FINISH);
const noBusiness = decide(codeOnly.state, { type: "session", event: FINISH, wabaId: "", phoneNumberId: "" });
check("coexistence finish without a business account is not exchanged", noBusiness.action === "fail" && /not exchanged/.test(noBusiness.message) && /Retry/.test(noBusiness.message) && noBusiness.state.code === "");
const standard = decide(codeOnly.state, { type: "session", event: "FINISH", wabaId: "123456789012345", phoneNumberId: "987654321098765" });
check("ordinary Embedded Signup finish is rejected", standard.action === "fail" && /not the Business App coexistence finish/.test(standard.message));
const timed = decide(codeOnly.state, { type: "timeout" });
check("a missing coexistence event does not exchange the code", timed.action === "fail" && /not exchanged/.test(timed.message) && timed.state.code === "");
const sdkOff = decide({ code: "", event: "", wabaId: "", phoneNumberId: "" }, { type: "closed" });
check("a login with no code names the JavaScript SDK setting", /JavaScript SDK/.test(sdkOff.message) && /not marked connected/.test(sdkOff.message) && sdkOff.state.code === "" && !/selected_business_id/.test(sdkOff.message));
const cancelled = decide(both.state, { type: "cancel" });
check("cancel does not keep the code", cancelled.action === "fail" && cancelled.state.code === "" && /not marked connected/.test(cancelled.message));
const emptyWait = decide({ code: "", event: "", wabaId: "", phoneNumberId: "" }, { type: "timeout" });
check("a signup with no code and no finish event stays disconnected", emptyWait.action === "fail" && /not marked connected/.test(emptyWait.message) && /Retry/.test(emptyWait.message) && emptyWait.state.code === "");
const opening = decide({ code: "", event: "", wabaId: "", phoneNumberId: "" }, { type: "waiting" });
check("opening Meta is not treated as a connection", opening.action === "wait" && opening.state.code === "");
const stepped = decide({ code: "", event: "", wabaId: "", phoneNumberId: "" }, { type: "cancel", step: "BUSINESS_ACCOUNT_SELECTION", errorCode: "100" });
check("a cancel names the abandoned screen and stays disconnected", stepped.action === "fail" && /BUSINESS_ACCOUNT_SELECTION/.test(stepped.message) && /not marked connected/.test(stepped.message) && stepped.state.code === "");
const block = ctx.window.AIJewelCoexistence.launchBlocker;
const httpBlock = block({ protocol: "http:", origin: "http://localhost:8080" });
check("an http page does not open Meta", /empty selected_business_id/.test(httpBlock) && /not marked connected/.test(httpBlock) && /HTTPS/.test(httpBlock));
check("an https page on a public domain is allowed to open Meta", block({ protocol: "https:", origin: "https://crm.example.com" }) === "");
check("the exact site root may open Meta", block({ protocol: "https:", origin: "https://crm.example.com", href: "https://crm.example.com/" }) === "");
check("a query string is not the registered redirect", /Strict mode/.test(block({ protocol: "https:", origin: "https://crm.example.com", href: "https://crm.example.com/?v=1" })) && /selected_business_id/.test(block({ protocol: "https:", origin: "https://crm.example.com", href: "https://crm.example.com/?v=1" })) && /not marked connected/.test(block({ protocol: "https:", origin: "https://crm.example.com", href: "https://crm.example.com/?v=1" })));
check("https localhost does not open Meta", /top-level domain/.test(block({ protocol: "https:", origin: "https://localhost:8080" })) && /Do not enter localhost/.test(block({ protocol: "https:", origin: "https://localhost:8080" })) && /not marked connected/.test(block({ protocol: "https:", origin: "https://localhost:8080" })));
const assets = ctx.window.AIJewelCoexistence.assetBlocker;
const emptyAssets = assets({ appId: "1121384280821009", appDomains: [], websiteUrlSet: false }, { protocol: "https:", origin: "https://crm.example.com" });
check("empty App Domains does not open Facebook", /App Domains is empty/.test(emptyAssets) && /Website URL is empty/.test(emptyAssets) && /Facebook was not opened/.test(emptyAssets) && /not marked connected/.test(emptyAssets));
const otherDomain = assets({ appDomains: ["other.example.org"], websiteUrlSet: true }, { protocol: "https:", origin: "https://crm.example.com" });
check("a different App Domain does not open Facebook", /does not include crm\.example\.com/.test(otherDomain));
check("localhost is not accepted as an App Domain", /top-level domain/.test(assets({ appDomains: ["localhost"], websiteUrlSet: true }, { protocol: "https:", origin: "https://localhost:8080" })) && /Do not enter localhost/.test(assets({ appDomains: ["localhost"], websiteUrlSet: true }, { protocol: "https:", origin: "https://localhost:8080" })));
check("matching App Domains can open Facebook", assets({ appDomains: ["crm.example.com"], websiteUrlSet: true }, { protocol: "https:", origin: "https://crm.example.com" }) === "");
check("an empty Website URL does not block a matching App Domain", assets({ appDomains: ["crm.example.com"], websiteUrlSet: false }, { protocol: "https:", origin: "https://crm.example.com" }) === "");
check("an unknown domain read does not block", assets({ appDomains: null, websiteUrlSet: null }, { protocol: "https:", origin: "https://crm.example.com" }) === "");
const hint = ctx.window.AIJewelCoexistence.redirectHint({ protocol: "https:", origin: "https://localhost:8080" });
check("localhost is not offered as an App Domain", /top-level domain/.test(hint) && /Do not enter localhost/.test(hint) && !/set App Domains to localhost/.test(hint) && /not marked connected/.test(hint));
const parse = ctx.window.AIJewelCoexistence.parseSignupMessage;
const wrapped = 'xd_frame {"type":"WA_EMBEDDED_SIGNUP","event":"FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING","data":{"waba_id":"123456789012345","phone_number_id":"987654321098765","business_id":"111111111111111"}}';
const parsedWrap = parse(wrapped);
check("a wrapped Facebook message still yields the coexistence finish", parsedWrap && parsedWrap.event === FINISH && parsedWrap.wabaId === "123456789012345" && parsedWrap.businessId === "111111111111111" && parsedWrap.hasBusiness === true);
const portfolio = decide(codeOnly.state, { type: "session", event: FINISH, wabaId: "123456789012345", phoneNumberId: "987654321098765", businessId: "111111111111111" });
check("the selected business portfolio is kept with the finish event", portfolio.action === "exchange" && portfolio.state.businessId === "111111111111111" && portfolio.state.wabaId === "123456789012345");
const wrongPortfolio = decide(codeOnly.state, { type: "session", event: FINISH, wabaId: "123456789012345", phoneNumberId: "987654321098765", businessId: "999999999999999", expectedBusinessId: "111111111111111", expectedWabaId: "123456789012345" });
check("a different business portfolio is not exchanged", wrongPortfolio.action === "fail" && /different Business portfolio/.test(wrongPortfolio.message) && wrongPortfolio.state.code === "");
const wrongAccount = decide(codeOnly.state, { type: "session", event: FINISH, wabaId: "555555555555555", phoneNumberId: "987654321098765", businessId: "111111111111111", expectedBusinessId: "111111111111111", expectedWabaId: "123456789012345" });
check("a different WhatsApp account is not exchanged", wrongAccount.action === "fail" && /different WhatsApp account/.test(wrongAccount.message) && wrongAccount.state.code === "");
const described = ctx.window.AIJewelCoexistence.describeFacebookMessage("https://www.facebook.com/dialog?code=" + "A".repeat(40) + "&selected_business_id=", "https://www.facebook.com");
check("an ignored facebook message does not include the authorization code", described.indexOf("A".repeat(20)) < 0 && /Field names: code,selected_business_id/.test(described) && /string of length/.test(described));
const named = ctx.window.AIJewelCoexistence.describeFacebookMessage({ type: "plugin_ready", event: "RESIZE", width: 400 }, "https://www.facebook.com");
check("an ignored facebook object names its type and event", /type=plugin_ready/.test(named) && /event=RESIZE/.test(named) && named.indexOf("400") < 0);
const xd = ctx.window.AIJewelCoexistence.describeFacebookMessage("cb=1&domain=crm.example.com&relation=opener&frame=x&code=" + "A".repeat(40) + "&base_domain=crm.example.com", "https://www.facebook.com");
check("the facebook login channel is not treated as the signup result", /login channel/.test(xd) && xd.indexOf("A".repeat(20)) < 0 && /FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING/.test(xd));
const wait = ctx.window.AIJewelCoexistence.signupWaitMs;
check("a login code does not end the wait", wait({ code: "present", event: "" }) === 300000);
check("a finish event without a code waits briefly", wait({ code: "", event: FINISH }) === 12000);
const otherEvent = ctx.window.AIJewelCoexistence.parseSignupMessage({ type: "plugin_ready", event: "RESIZE" });
check("a named non-finish event is recognized and not treated as success", otherEvent && otherEvent.unrecognized === true && otherEvent.event === "RESIZE");
const encoded = "https://www.facebook.com/dialog/return#" + encodeURIComponent(JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: FINISH, data: { waba_id: "123456789012345", phone_number_id: "987654321098765" } }));
check("a Facebook fragment still yields the coexistence finish", parse(encoded).event === FINISH && parse(encoded).wabaId === "123456789012345");
check("ordinary Facebook noise is ignored", parse("fb-xd-fragment") === null && parse("for (;;);{\"xd\":1}") === null);
check("an unreadable signup mention is not exchanged", parse("WA_EMBEDDED_SIGNUP " + "A".repeat(40)).unreadable === true && !parse("WA_EMBEDDED_SIGNUP " + "A".repeat(40)).wabaId);
const publicHint = ctx.window.AIJewelCoexistence.redirectHint({ protocol: "https:", origin: "https://crm.example.com" });
check("the failure names the redirect URI and does not select a business", /https:\/\/crm\.example\.com\//.test(publicHint) && /Valid OAuth Redirect URIs/.test(publicHint) && /only crm\.example\.com/.test(publicHint) && /https:\/\//.test(publicHint) && /App Domains/.test(publicHint) && /Edit settings/.test(publicHint) && /empty selected_business_id/.test(publicHint) && /not marked connected/.test(publicHint));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
