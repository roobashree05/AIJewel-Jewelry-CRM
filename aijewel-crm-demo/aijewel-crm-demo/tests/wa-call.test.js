/* Offline checks for the voice-call button decision. Meta is not contacted. */
const fs = require("fs");
const vm = require("vm");
const path = require("path");
let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log((ok ? "  PASS  " : "  FAIL  ") + name); };
const ctx = { window: {}, globalThis: {} };
ctx.window.window = ctx.window;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "wa-call.js"), "utf8").replace("globalThis", "window"), ctx);
const decide = ctx.window.WaCall.decideCallClick;
check("calling not enabled does not open an offer", decide({ canCall: false, permissionRequestAllowed: false, blocker: "Meta reports calling status NOT_SET" }).action === "stop");
check("missing permission asks before any call", decide({ canCall: false, permissionRequestAllowed: true, blocker: "not granted" }).action === "permission");
check("an allowed customer can create an offer", decide({ canCall: true }).action === "offer");
check("an empty response does not start a call", decide(null).action === "stop");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
