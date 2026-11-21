/**
 * Call decisions and stored call rows. Meta is not called and no number is dialed.
 */
import path from "path";
import os from "os";
import fs from "fs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aijewel-call-"));
process.env.DATABASE_FILE = path.join(tmp, "call.db");
process.env.WHATSAPP_PROVIDER = "mock";
process.env.META_WABA_ID = "";
process.env.META_PHONE_NUMBER_ID = "";
process.env.META_ACCESS_TOKEN = "";
process.env.APP_ENCRYPTION_KEY = "unit-test-encryption-key-0123456789";

const { interpretCallingSettings, interpretCallPermission, sdpProblem, mapCallEvent, callPermissionReplyText } = require("../src/utils/calling");
const { Repo } = require("../src/db/repo");

let pass = 0, fail = 0;
const check = (name: string, ok: boolean) => { ok ? pass++ : fail++; console.log((ok ? "  PASS  " : "  FAIL  ") + name); };

const offer = "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
check("a real audio offer is accepted", sdpProblem(offer) === null);
check("a missing offer is refused before Meta", /Nothing was dialed/.test(String(sdpProblem(""))));

check("NOT_SET calling is not eligible", interpretCallingSettings({ calling: { status: "NOT_SET" } }).enabled === false);
check("ENABLED calling is eligible", interpretCallingSettings({ calling: { status: "ENABLED" } }).enabled === true);

const denied = interpretCallPermission({ permission: { status: "no_permission" }, actions: [{ action_name: "start_call", can_perform_action: false }, { action_name: "send_call_permission_request", can_perform_action: true }] });
check("missing permission does not allow a call", denied.allowed === false && denied.canRequest === true);
const expired = interpretCallPermission({ permission: { status: "temporary", expiration_time: 1 }, actions: [{ action_name: "start_call", can_perform_action: true }] }, Date.now());
check("an expired permission does not allow a call", expired.allowed === false && expired.status === "expired");
const granted = interpretCallPermission({ permission: { status: "permanent" }, actions: [{ action_name: "start_call", can_perform_action: true }] });
check("a permanent permission allows a call", granted.allowed === true);
const acceptedReply = callPermissionReplyText({ type: "call_permission_reply", call_permission_reply: { response: "accept", expiration_timestamp: 1893456000 } });
check("an accept reply is recorded and does not dial", /accepted/.test(acceptedReply) && /only when Meta/.test(acceptedReply));
check("a reject reply does not allow a call", /rejected/.test(String(callPermissionReplyText({ call_permission_reply: { response: "reject" } }))));

const ringing = mapCallEvent({ id: "wacid.1", event: "connect", status: "RINGING", session: { sdp: offer } });
check("a ringing webhook is not treated as connected", ringing.status === "RINGING" && ringing.sdp === offer);
const accepted = mapCallEvent({ id: "wacid.1", event: "connect", status: "ACCEPTED" });
check("an accepted webhook is connected", accepted.status === "CONNECTED");
check("a second ringing event stays ringing", mapCallEvent({ id: "wacid.1", event: "connect", status: "RINGING" }).status === "RINGING");
check("terminate ends the call", mapCallEvent({ id: "wacid.1", event: "terminate" }).status === "ENDED");

const contact = Repo.findOrCreateContact("919876543210", "Consenting test");
const convo = Repo.findOrCreateConversation(contact.id);
const call = Repo.createCall(convo.id, "voice", "business_initiated", undefined, "INITIATED");
check("a new call is stored as initiated, not ringing", call.status === "INITIATED");
Repo.setCallProviderId(call.id, "wacid.1");
const first = mapCallEvent({ id: "wacid.1", event: "connect", status: "RINGING", session: { sdp: offer } });
Repo.addCallEvent(first.providerCallId, "connect", { id: "wacid.1", status: "RINGING" });
Repo.setCallAnswer(call.id, first.sdp);
Repo.updateCallStatus(call.id, first.status);
const second = mapCallEvent({ id: "wacid.1", event: "connect", status: "RINGING", session: { sdp: offer } });
Repo.addCallEvent(second.providerCallId, "connect", { id: "wacid.1", status: "RINGING" });
Repo.setCallAnswer(call.id, second.sdp);
const saved = Repo.getCall(call.id);
const events = Repo.listCallEvents(10).filter((e: { provider_call_id: string }) => e.provider_call_id === "wacid.1");
check("the call row keeps ringing and one SDP answer after a duplicate webhook", saved.status === "RINGING" && saved.sdp_answer === offer && events.length === 2);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
