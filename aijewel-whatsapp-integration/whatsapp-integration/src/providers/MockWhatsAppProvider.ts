import { v4 as uuid } from "uuid";
import { WhatsAppProvider, SendTextResult, CallPermissionResult, CallInitiateResult } from "./WhatsAppProvider";

/** Unchanged mock behaviour for local/demo mode — no real network calls. */
export class MockWhatsAppProvider implements WhatsAppProvider {
  async sendMessage(to: string, text: string): Promise<SendTextResult> {
    return { providerMessageId: "mock-" + uuid(), status: "SENT" };
  }
  async sendTemplate(to: string, templateName: string, languageCode: string, params: string[]): Promise<SendTextResult> {
    return { providerMessageId: "mock-" + uuid(), status: "SENT" };
  }
  async markAsRead(providerMessageId: string): Promise<void> {
    return;
  }
  async requestCallPermission(to: string): Promise<CallPermissionResult> {
    return { requested: false, error: "Demo mode does not send a WhatsApp call-permission request." };
  }
  async initiateVoiceCall(_to: string, _sdp: string): Promise<CallInitiateResult> {
    return { callId: "", status: "FAILED", error: "Demo mode does not place a WhatsApp call." };
  }
  async terminateVoiceCall(_providerCallId: string): Promise<{ ok: boolean; error?: string }> {
    return { ok: false, error: "Demo mode has no WhatsApp call to end." };
  }
  async sendVideoCallFallback(to: string): Promise<SendTextResult> {
    return { providerMessageId: "mock-" + uuid(), status: "SENT" };
  }
}
