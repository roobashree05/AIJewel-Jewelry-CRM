import axios from "axios";
import { config, graphBaseUrl } from "../config";
import { WhatsAppProvider, SendTextResult, CallPermissionResult, CallInitiateResult } from "./WhatsAppProvider";
import { friendlyMetaError } from "../utils/metaErrors";

function assertConfigured() {
  const { phoneNumberId, accessToken } = config.meta;
  if (!phoneNumberId || !accessToken) {
    throw new Error(
      "MetaWhatsAppProvider is not configured. Set META_PHONE_NUMBER_ID and META_ACCESS_TOKEN in .env " +
      "(from developers.facebook.com > your App > WhatsApp > API Setup)."
    );
  }
}

function client() {
  return axios.create({
    baseURL: `${graphBaseUrl()}/${config.meta.phoneNumberId}`,
    headers: {
      Authorization: `Bearer ${config.meta.accessToken}`,
      "Content-Type": "application/json",
    },
    timeout: 15000,
  });
}

/**
 * Real WhatsApp Business Platform (Cloud API) integration.
 * Every method here performs an actual HTTPS call to graph.facebook.com —
 * nothing is simulated. Requires a verified WABA, a Cloud API phone number,
 * and a permanent System User access token (see README "Setup" section).
 */
export class MetaWhatsAppProvider implements WhatsAppProvider {
  async sendMessage(to: string, text: string): Promise<SendTextResult> {
    assertConfigured();
    try {
      const res = await client().post("/messages", {
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: text, preview_url: false },
      });
      const id = res.data?.messages?.[0]?.id;
      if (!id) return { providerMessageId: "", status: "FAILED", error: "Meta accepted the request but returned no message id, so delivery cannot be tracked." };
      return { providerMessageId: id, status: "SENT" };
    } catch (err: any) {
      return this.failure(err);
    }
  }

  async sendTemplate(to: string, templateName: string, languageCode: string, params: string[]): Promise<SendTextResult> {
    assertConfigured();
    try {
      const res = await client().post("/messages", {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: templateName,
          language: { code: languageCode },
          components: params.length
            ? [{ type: "body", parameters: params.map((p) => ({ type: "text", text: p })) }]
            : [],
        },
      });
      const id = res.data?.messages?.[0]?.id;
      if (!id) return { providerMessageId: "", status: "FAILED", error: "Meta accepted the request but returned no message id, so delivery cannot be tracked." };
      return { providerMessageId: id, status: "SENT" };
    } catch (err: any) {
      return this.failure(err);
    }
  }

  async markAsRead(providerMessageId: string): Promise<void> {
    assertConfigured();
    try {
      await client().post("/messages", {
        messaging_product: "whatsapp",
        status: "read",
        message_id: providerMessageId,
      });
    } catch (err: any) {
      // Non-fatal — log and continue; a failed read receipt shouldn't break the flow.
      console.error("markAsRead failed:", err?.response?.data || err.message);
    }
  }

  // ── Calling ────────────────────────────────────────────────────────────
  // Business-initiated calling requires the recipient's call permission first.
  // See: developers.facebook.com/documentation/business-messaging/whatsapp/calling
  // NOTE: Meta's Calling API surface (fields for SDP/ICE/DTLS negotiation) is
  // still evolving and gated behind separate calling-feature enablement on
  // your WABA. Verify field names against the current docs before relying on
  // this in production — this implements the documented REST call sequence,
  // but the actual audio media pipeline (WebRTC peer connection, SDP answer)
  // must be completed by a WebRTC-capable client (browser or SDK), which is
  // outside what a plain REST call can do.
  async requestCallPermission(to: string): Promise<CallPermissionResult> {
    assertConfigured();
    try {
      const res = await client().post("/messages", {
        messaging_product: "whatsapp",
        to,
        type: "interactive",
        interactive: {
          type: "call_permission_request",
          body: { text: "We'd like to call you to help with your enquiry. Is that okay?" },
          action: { name: "call_permission_request" },
        },
      });
      return { requested: true, providerRequestId: res.data?.messages?.[0]?.id };
    } catch (err: any) {
      return { requested: false, error: err?.response?.data?.error?.message || err.message };
    }
  }

  async initiateVoiceCall(to: string, sdp: string): Promise<CallInitiateResult> {
    assertConfigured();
    try {
      const res = await client().post("/calls", {
        messaging_product: "whatsapp",
        to,
        action: "connect",
        session: { sdp_type: "offer", sdp },
      });
      const callId = String(res.data?.calls?.[0]?.id || "");
      if (!callId) return { callId: "", status: "FAILED", error: "Meta did not return a WhatsApp call id. The call was not marked ringing." };
      return { callId, status: "INITIATED" };
    } catch (err: any) {
      const metaErr = err?.response?.data?.error;
      const raw = metaErr?.error_user_msg || metaErr?.message || err?.message || "Meta did not start the call.";
      return { callId: "", status: "FAILED", error: friendlyMetaError(metaErr?.code, raw, metaErr?.error_subcode) };
    }
  }

  async terminateVoiceCall(providerCallId: string): Promise<{ ok: boolean; error?: string }> {
    assertConfigured();
    try {
      await client().post("/calls", { messaging_product: "whatsapp", call_id: providerCallId, action: "terminate" });
      return { ok: true };
    } catch (err: any) {
      const metaErr = err?.response?.data?.error;
      return { ok: false, error: friendlyMetaError(metaErr?.code, metaErr?.error_user_msg || metaErr?.message || err?.message || "Meta did not end the call.", metaErr?.error_subcode) };
    }
  }

  async sendVideoCallFallback(to: string): Promise<SendTextResult> {
    // Native video calling is not yet generally available on the Business
    // Platform (Meta docs mark it "planned / in development"). Closest
    // officially-supported alternative: send a meeting link over WhatsApp.
    if (!config.calling.videoFallbackUrl) {
      return { providerMessageId: "", status: "FAILED", error: "VIDEO_CALL_FALLBACK_URL is not set in .env" };
    }
    return this.sendMessage(to, `Let's continue over video — join here: ${config.calling.videoFallbackUrl}`);
  }

  private failure(err: any): SendTextResult {
    const metaErr = err?.response?.data?.error;
    const raw = metaErr?.error_user_msg || metaErr?.message || err?.message || "Unknown error";
    // Only Meta's error body is logged — never the request headers (which carry the access token).
    console.error("MetaWhatsAppProvider error:", metaErr ? JSON.stringify(metaErr) : raw);
    return { providerMessageId: "", status: "FAILED", error: friendlyMetaError(metaErr?.code, raw) };
  }
}
