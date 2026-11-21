/* Offline checks for the Connect WhatsApp field rules. Run: node tests/wa-connect.test.js */
const fs = require("fs");
const vm = require("vm");
const path = require("path");

let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log((ok ? "  PASS  " : "  FAIL  ") + name + (ok ? "" : "  -> " + d)); };
const ctx = { window: {} };
ctx.window.window = ctx.window;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "wa-connect.js"), "utf8"), ctx);
const W = ctx.window.WaConnect;

check("missing credentials", !!W.credentialError("", ""));
check("WABA must be numeric", !!W.credentialError("phone", "E".repeat(30)));
check("Bearer prefix and line breaks are removed before the token is checked", W.credentialError("123456789012345", "Bearer " + "E".repeat(15) + "\n" + "E".repeat(15)) === null && W.cleanToken("Bearer " + "E".repeat(15) + "\n" + "E".repeat(15)) === "E".repeat(30));
check("short token rejected", !!W.credentialError("123456789012345", "short-token"));
check("well-formed credentials pass the local check", W.credentialError("123456789012345", "E".repeat(40)) === null);
check("missing phone", !!W.phoneError("91", ""));
check("too-short phone", !!W.phoneError("91", "12345"));
check("country code required", !!W.phoneError("", "9876543210"));
check("plausible phone passes the local check", W.phoneError("91", "9876543210") === null);
check("OTP must be 6 digits", !!W.otpPinError("12ab", "123456"));
check("PIN must be 6 digits", !!W.otpPinError("123456", "12345"));
check("6-digit OTP and PIN pass the local check", W.otpPinError("123456", "654321") === null);
check("rules do not claim a number is connected", !/connected successfully/i.test(JSON.stringify(W)));
check("Send OTP stays disabled while the Business app is preserved", W.cloudOtpAllowed(false) === false && W.cloudOtpAllowed(undefined) === false && W.cloudOtpAllowed(true) === true);
check("Verify stays off before an OTP is requested", W.verifyReady({ cloudOnly: true, otp: "123456", pin: "654321", otpRequested: false }) === false);
check("Verify stays off while the Business app is preserved", W.verifyReady({ cloudOnly: false, otp: "123456", pin: "654321", otpRequested: true }) === false);
check("Verify turns on after a requested OTP and a 6-digit PIN", W.verifyReady({ cloudOnly: true, otp: "123456", pin: "654321", otpRequested: true }) === true);
check("Verify turns on for a PIN when Meta already verified the code", W.verifyReady({ cloudOnly: true, otp: "", pin: "654321", codeVerified: true }) === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
