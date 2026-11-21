export interface SendTextResult {
  providerMessageId: string;
  status: "SENT" | "FAILED";
  error?: string;
}

export interface CallPermissionResult {
  requested: boolean;
  providerRequestId?: string;
  error?: string;
}

export interface CallInitiateResult {
  callId: string;
  status: "INITIATED" | "FAILED";
  error?: string;
}

/**
 * Same abstraction described in the master spec (Section 11):
 * business logic only ever talks to this interface. MockWhatsAppProvider
 * and MetaWhatsAppProvider are interchangeable via WHATSAPP_PROVIDER env var.
 */
export interface WhatsAppProvider {
  sendMessage(to: string, text: string): Promise<SendTextResult>;
  sendTemplate(to: string, templateName: string, languageCode: string, params: string[]): Promise<SendTextResult>;
  markAsRead(providerMessageId: string): Promise<void>;

  // Calling (Section 3/4 of the WhatsApp Full Feature Update)
  requestCallPermission(to: string): Promise<CallPermissionResult>;
  initiateVoiceCall(to: string, sdp: string): Promise<CallInitiateResult>;
  terminateVoiceCall(providerCallId: string): Promise<{ ok: boolean; error?: string }>;
  sendVideoCallFallback(to: string): Promise<SendTextResult>;
}
