import { Repo, Message } from "../db/repo";
import { emit } from "../realtime/socket";

// Status progression — a late/out-of-order "delivered" must never overwrite "read".
const RANK: Record<string, number> = { SENT: 1, DELIVERED: 2, READ: 3 };

export function isStatusAllowed(current: string, next: string): boolean {
  if (next === "FAILED") return current !== "DELIVERED" && current !== "READ";
  return (RANK[next] || 0) > (RANK[current] || 0);
}

/**
 * Applies one provider status (SENT | DELIVERED | READ | FAILED) to a stored message and pushes it to the CRM.
 * Returns the updated message, or undefined if nothing changed (unknown message, duplicate, or out-of-order event).
 */
export function applyStatus(providerMessageId: string, next: string, error?: string): Message | undefined {
  const current = Repo.findMessageByProviderId(providerMessageId);
  if (!current || !isStatusAllowed(current.status, next)) return undefined;
  const updated = Repo.updateMessageStatusByProviderId(providerMessageId, next, error);
  if (updated) {
    emit("message:status", { conversationId: updated.conversation_id, messageId: updated.id, providerMessageId, status: next, error: next === "FAILED" ? error : undefined });
  }
  return updated;
}

/** Called right after an outbound message is saved: applies any status that reached us before the message existed. */
export function applyStashedStatuses(providerMessageId: string): Message | undefined {
  let last: Message | undefined;
  for (const s of Repo.takeStashedStatuses(providerMessageId)) {
    last = applyStatus(providerMessageId, s.status, s.error || undefined) || last;
  }
  return last;
}
