import { Router } from "express";
import axios from "axios";
import { actorOf } from "../auth/auth";
import { Repo } from "../db/repo";
import { getWhatsAppProvider } from "../providers";
import { emit } from "../realtime/socket";
import { config, graphBaseUrl } from "../config";
import { activeMode } from "../connection/state";
import { sendBlockedReason } from "../utils/sendGuard";
import { interpretCallingSettings, interpretCallPermission, sdpProblem } from "../utils/calling";
import { friendlyMetaError } from "../utils/metaErrors";
import { toWhatsAppId } from "../utils/phone";

function graphErr(e: any): string {
  const er = e?.response?.data?.error;
  return friendlyMetaError(er?.code, er?.error_user_msg || er?.message || e?.message || "Meta could not be reached.", er?.error_subcode);
}

async function metaGet(path: string, params?: Record<string, string>) {
  return axios.get(`${graphBaseUrl()}/${config.meta.phoneNumberId}${path}`, {
    headers: { Authorization: `Bearer ${config.meta.accessToken}` },
    params,
    timeout: 20000,
  });
}

export const callsRouter = Router();

function callBlocker(): string | null {
  if (activeMode() !== "cloud" || config.meta.tokenAuthenticated !== true || !config.meta.phoneNumberId || !config.meta.accessToken) {
    return "The WhatsApp number is not connected to Cloud API, so no WhatsApp call was placed. Mode is " + activeMode() + ".";
  }
  return null;
}

async function readinessFor(waId: string) {
  const blocked = callBlocker();
  if (blocked) return { canCall: false, permissionRequestAllowed: false, callingStatus: null, permission: null, blocker: blocked };
  let calling;
  try {
    const settings = await metaGet("/settings");
    calling = interpretCallingSettings(settings.data);
  } catch (e) {
    return { canCall: false, permissionRequestAllowed: false, callingStatus: null, permission: null, blocker: "Could not read calling settings: " + graphErr(e) };
  }
  if (!calling.enabled) return { canCall: false, permissionRequestAllowed: false, callingStatus: calling.status, permission: null, blocker: calling.message };
  try {
    const perm = await metaGet("/call_permissions", { user_wa_id: waId });
    const view = interpretCallPermission(perm.data);
    return {
      canCall: view.allowed,
      permissionRequestAllowed: view.canRequest && !view.allowed,
      callingStatus: calling.status,
      permission: view.status,
      permissionExpiresAt: view.expiresAt,
      blocker: view.allowed ? "" : view.message,
    };
  } catch (e) {
    return { canCall: false, permissionRequestAllowed: false, callingStatus: calling.status, permission: null, blocker: "Could not read call permission: " + graphErr(e) };
  }
}

// GET /api/calls
callsRouter.get("/", (req, res) => {
  res.json(Repo.listCalls().map((c) => ({ ...c, sdp_answer: undefined, hasAnswer: !!c.sdp_answer })));
});

callsRouter.get("/readiness", async (req, res) => {
  const convo = Repo.getConversation(String(req.query.conversationId || "")) as any;
  if (!convo) return res.status(404).json({ error: "Conversation not found", canCall: false });
  const waId = toWhatsAppId(String(convo.contact_wa_id || ""));
  if (!waId) return res.status(400).json({ error: "This customer does not have a valid WhatsApp number.", canCall: false });
  const ready = await readinessFor(waId);
  res.json({ ...ready, waId, phoneNumberId: config.meta.phoneNumberId || null, connected: callBlocker() == null });
});

callsRouter.post("/permission", async (req, res) => {
  const convo = Repo.getConversation(String(req.body?.conversationId || "")) as any;
  if (!convo) return res.status(404).json({ error: "Conversation not found" });
  const blocked = callBlocker();
  if (blocked) return res.status(409).json({ error: blocked, requested: false });
  const waId = toWhatsAppId(String(convo.contact_wa_id || ""));
  if (!waId) return res.status(400).json({ error: "This customer does not have a valid WhatsApp number.", requested: false });
  const ready = await readinessFor(waId);
  if (!ready.permissionRequestAllowed) return res.status(409).json({ error: ready.blocker || "Meta is not accepting a call-permission request for this customer.", requested: false });
  const result = await getWhatsAppProvider().requestCallPermission(waId);
  if (!result.requested) return res.status(502).json({ error: result.error || "Meta did not accept the call-permission request.", requested: false });
  res.json({ requested: true, providerRequestId: result.providerRequestId, message: "Meta accepted the call-permission message. The customer has not granted permission until WhatsApp says so. No call was placed." });
});

callsRouter.get("/:id", (req, res) => {
  const call = Repo.getCall(req.params.id);
  if (!call) return res.status(404).json({ error: "Call not found." });
  res.json({ id: call.id, status: call.status, providerCallId: call.provider_call_id, startedAt: call.started_at, endedAt: call.ended_at, sdpAnswer: call.sdp_answer || null });
});

// POST /api/calls  { conversationId, type: 'voice' | 'video_fallback', sdp? }
callsRouter.post("/", async (req, res) => {
  const { conversationId, type, sdp } = req.body || {};
  if (!conversationId || !type) return res.status(400).json({ error: "conversationId and type are required" });

  const convo = Repo.getConversation(conversationId) as any;
  if (!convo) return res.status(404).json({ error: "Conversation not found" });

  const provider = getWhatsAppProvider();

  const blocked = activeMode() === "mock" ? null : sendBlockedReason(convo.contact_wa_id);
  if (blocked) return res.status(403).json({ error: blocked });

  if (type === "voice") {
    const waId = toWhatsAppId(String(convo.contact_wa_id || ""));
    if (!waId) return res.status(400).json({ error: "This customer does not have a valid WhatsApp number. Nothing was dialed." });
    const stop = callBlocker();
    if (stop) return res.status(409).json({ error: stop });
    const offer = sdpProblem(sdp);
    if (offer) return res.status(400).json({ error: offer });
    const ready = await readinessFor(waId);
    if (!ready.canCall) return res.status(409).json({ error: ready.blocker || "Meta did not allow this call. Nothing was dialed.", callingStatus: ready.callingStatus, permission: ready.permission });
    const call = Repo.createCall(conversationId, "voice", "business_initiated", undefined, "INITIATED");
    const result = await provider.initiateVoiceCall(waId, String(sdp));
    if (!result.callId || result.status === "FAILED") {
      const updated = Repo.updateCallStatus(call.id, "FAILED");
      emit("call:new", updated);
      return res.status(502).json({ error: result.error || "Meta did not start the call.", call: updated });
    }
    Repo.setCallProviderId(call.id, result.callId);
    const updated = Repo.getCall(call.id);
    emit("call:new", updated);
    return res.status(201).json({ ...updated, providerCallId: result.callId, message: "Meta accepted the call request and returned a call id. The call is not ringing until a WhatsApp webhook says so." });
  }

  if (type === "video_fallback") {
    // Native WhatsApp video calling is not yet generally available on the
    // Business Platform — this sends a real WhatsApp message with a meeting
    // link instead, and logs it as a call attempt for CRM/reporting purposes.
    const call = Repo.createCall(conversationId, "video_fallback", "business_initiated");
    const result = await provider.sendVideoCallFallback(convo.contact_wa_id);
    const updated = Repo.updateCallStatus(call.id, result.status === "SENT" ? "ENDED" : "FAILED", 0);
    emit("call:new", updated);
    return res.status(201).json(updated);
  }

  return res.status(400).json({ error: "type must be 'voice' or 'video_fallback'" });
});

// POST /api/calls/:id/status  { status, durationSeconds }  — called by your
// WebRTC client to report real call lifecycle events (CONNECTED/ENDED/etc).
callsRouter.post("/:id/status", async (req, res) => {
  const { status, durationSeconds } = req.body || {};
  if (status === "RINGING" || status === "CONNECTED") {
    return res.status(409).json({ error: "Ringing and connected come only from a WhatsApp webhook. This call was not marked " + status + "." });
  }
  if (status !== "ENDED" && status !== "FAILED") return res.status(400).json({ error: "status must be ENDED or FAILED." });
  const call = Repo.getCall(req.params.id);
  if (!call) return res.status(404).json({ error: "Call not found." });
  if (status === "ENDED" && call.provider_call_id && activeMode() === "cloud") {
    const ended = await getWhatsAppProvider().terminateVoiceCall(call.provider_call_id);
    if (!ended.ok) return res.status(502).json({ error: ended.error || "Meta did not end the call.", call });
  }
  const dur = Number.isFinite(Number(durationSeconds)) && Number(durationSeconds) >= 0 ? Math.floor(Number(durationSeconds)) : undefined;
  const updated = Repo.updateCallStatus(req.params.id, status, dur);
  emit("call:status", updated);
  Repo.logAudit(actorOf(req), `Call ${status}`, "Call", req.params.id, req.ip);
  res.json(updated);
});

// POST /api/calls/:id/recording — NOT a WhatsApp/Meta feature. Meta's
// platform does not record calls or provide a recording endpoint; audio
// flows peer-to-peer via WebRTC. If you want recordings, your own WebRTC
// client must capture the local MediaStream (with explicit caller/callee
// consent — see README "Recording & transcripts — legal note") and upload
// it to your own storage. This endpoint just accepts that upload.
callsRouter.post("/:id/recording", (req, res) => {
  res.status(501).json({
    error: "Not implemented in this scaffold.",
    note: "Wire this to your own file storage (S3/local) once your WebRTC client captures the MediaStream client-side. WhatsApp/Meta does not provide call recordings.",
  });
});
