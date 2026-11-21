import { config } from "../config";

/** Digits only, so "+91 98410 12345" and "919841012345" compare equal. */
const digits = (s: string) => String(s || "").replace(/\D/g, "");

/**
 * Safe-testing guard (SEND_ALLOWLIST). When the list is empty every number is allowed.
 * When it has entries, real WhatsApp messages and calls may only go to those numbers.
 */
export function sendBlockedReason(waId: string, list: string[] = config.sendAllowlist): string | null {
  if (!list.length) return null;
  return list.includes(digits(waId)) ? null : "Blocked by SEND_ALLOWLIST: this number is not on the allowed test list, so nothing was sent.";
}
