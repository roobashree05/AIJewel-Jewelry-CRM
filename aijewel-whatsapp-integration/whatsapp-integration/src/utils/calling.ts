/** Decisions for WhatsApp business-initiated calls. These functions do not call Meta. */

export interface CallingSettingsView {
  enabled: boolean;
  status: string;
  message: string;
}

export interface CallPermissionView {
  allowed: boolean;
  status: string;
  expiresAt: string | null;
  canRequest: boolean;
  message: string;
}

export interface MappedCallEvent {
  providerCallId: string;
  status: "INITIATED" | "RINGING" | "CONNECTED" | "ENDED" | "FAILED" | "REJECTED";
  sdp: string | null;
}

export function interpretCallingSettings(data: unknown): CallingSettingsView {
  const calling = data && typeof data === "object" ? (data as { calling?: { status?: unknown } }).calling : null;
  const status = String(calling && calling.status || "NOT_SET").toUpperCase();
  if (status === "ENABLED") {
    return { enabled: true, status, message: "Meta reports calling status ENABLED for this phone number." };
  }
  return {
    enabled: false,
    status,
    message: "Meta reports calling status " + status + " for this phone number. Business-initiated WhatsApp calls stay off until Calling is enabled for that number in WhatsApp Manager. Nothing was dialed.",
  };
}

export function interpretCallPermission(data: unknown, nowMs = Date.now()): CallPermissionView {
  const body = data && typeof data === "object" ? data as { permission?: { status?: unknown; expiration_time?: unknown }; actions?: { action_name?: unknown; can_perform_action?: unknown }[] } : {};
  const actions = Array.isArray(body.actions) ? body.actions : [];
  const start = actions.find((a) => String(a.action_name || "") === "start_call");
  const request = actions.find((a) => String(a.action_name || "") === "send_call_permission_request");
  const canRequest = !request || request.can_perform_action === true;
  const permission = body.permission || {};
  const status = String(permission.status || "no_permission");
  const expiryRaw = Number(permission.expiration_time);
  const expiresAt = Number.isFinite(expiryRaw) && expiryRaw > 0 ? new Date(expiryRaw * 1000).toISOString() : null;
  const expired = expiresAt != null && Date.parse(expiresAt) <= nowMs;
  if (start && start.can_perform_action === true && !expired) {
    return { allowed: true, status, expiresAt, canRequest, message: "Meta allows a call to this WhatsApp user." + (expiresAt ? " Permission expires " + expiresAt + "." : "") };
  }
  if (expired) {
    return { allowed: false, status: "expired", expiresAt, canRequest, message: "The customer's call permission expired at " + expiresAt + ". No call was placed." };
  }
  return {
    allowed: false,
    status,
    expiresAt,
    canRequest,
    message: "This customer has not granted call permission (Meta status " + status + "). No call was placed.",
  };
}

/** Text stored for a customer's reply to a call-permission request. This does not grant permission to dial. */
export function callPermissionReplyText(interactive: unknown): string | null {
  if (!interactive || typeof interactive !== "object") return null;
  const body = interactive as { type?: unknown; call_permission_reply?: { response?: unknown; expiration_timestamp?: unknown } };
  const reply = body.call_permission_reply;
  if (!reply || typeof reply !== "object") return null;
  const response = String(reply.response || "").toLowerCase();
  const exp = Number(reply.expiration_timestamp);
  const when = Number.isFinite(exp) && exp > 0 ? " Meta timestamp " + new Date(exp * 1000).toISOString() + "." : "";
  if (response === "accept") return "Customer accepted the WhatsApp call permission request." + when + " A call is placed only when Meta's call permission check still allows it.";
  if (response === "reject") return "Customer rejected the WhatsApp call permission request. No call was placed.";
  return "Customer responded to the WhatsApp call permission request (" + (response || "unknown") + ")." + when;
}

/** A real offer is long and contains the SDP markers. A label or empty string is refused before Meta is called. */
export function sdpProblem(sdp: unknown): string | null {
  const text = String(sdp || "").trim();
  if (text.length < 40 || !/^v=0/m.test(text) || !/m=audio /.test(text)) {
    return "A WebRTC audio SDP offer from this browser is required before Meta can start a WhatsApp call. Nothing was dialed.";
  }
  return null;
}

export function mapCallEvent(event: unknown): MappedCallEvent | null {
  if (!event || typeof event !== "object") return null;
  const body = event as { id?: unknown; event?: unknown; status?: unknown; session?: { sdp?: unknown }; connection?: { webrtc?: { sdp?: unknown } } };
  const providerCallId = String(body.id || "");
  if (!providerCallId) return null;
  const name = String(body.event || "").toLowerCase();
  const status = String(body.status || "").toUpperCase();
  const rawSdp = body.session && body.session.sdp || body.connection && body.connection.webrtc && body.connection.webrtc.sdp;
  const sdp = typeof rawSdp === "string" && rawSdp.trim() ? rawSdp : null;
  if (name === "terminate") return { providerCallId, status: "ENDED", sdp };
  if (status === "REJECTED" || name === "reject") return { providerCallId, status: "REJECTED", sdp };
  if (status === "FAILED") return { providerCallId, status: "FAILED", sdp };
  if (status === "ACCEPTED") return { providerCallId, status: "CONNECTED", sdp };
  if (status === "RINGING") return { providerCallId, status: "RINGING", sdp };
  if (name === "connect") return { providerCallId, status: "INITIATED", sdp };
  return null;
}
