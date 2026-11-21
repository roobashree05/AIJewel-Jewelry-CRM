import { WhatsAppProvider } from "./WhatsAppProvider";
import { MockWhatsAppProvider } from "./MockWhatsAppProvider";
import { MetaWhatsAppProvider } from "./MetaWhatsAppProvider";
import { qrSession } from "./BaileysWhatsAppProvider";
import { activeMode } from "../connection/state";

const mock = new MockWhatsAppProvider();
const meta = new MetaWhatsAppProvider();

/** Chosen at call time, so connecting via QR / OTP from the CRM takes effect immediately (no restart). */
export function getWhatsAppProvider(): WhatsAppProvider {
  const mode = activeMode();
  return mode === "qr" ? qrSession : mode === "cloud" ? meta : mock;
}
