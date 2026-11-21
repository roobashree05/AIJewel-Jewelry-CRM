import { Router } from "express";
import { Repo } from "../db/repo";
import { toWhatsAppId, toDisplayFormat } from "../utils/phone";
import { activeMode } from "../connection/state";
import { qrSession } from "../providers/BaileysWhatsAppProvider";

export const contactsRouter = Router();

// POST /api/contacts  { phone, name, countryCode }
contactsRouter.post("/", async (req, res) => {
  const { phone, name, countryCode } = req.body || {};
  if (!phone) return res.status(400).json({ error: "phone is required" });

  // countryCode may be an ISO code ("IN") or a dial code ("91" / "+91") typed in the Add Customer form.
  let raw = String(phone).trim();
  let region: any = countryCode || "IN";
  let waId: string | null = null;
  if (/^\+?\d{1,4}$/.test(String(region))) {
    const dial = String(region).replace(/\D/g, "");
    const digits = raw.replace(/\D/g, "");
    if (raw.startsWith("+")) waId = toWhatsAppId(raw, "IN");
    else {
      waId = toWhatsAppId("+" + dial + digits.replace(/^0+/, ""), "IN");
      // Number already typed with its country code (e.g. 919841012345 with code 91)?
      if (!waId && digits.startsWith(dial)) waId = toWhatsAppId("+" + digits, "IN");
    }
    raw = waId ? "+" + waId : raw;
    region = "IN";
  } else {
    waId = toWhatsAppId(raw, region);
  }
  if (!waId) return res.status(400).json({ error: "Invalid phone number for the given country" });

  // In QR mode we can ask WhatsApp whether this number really has an account.
  if (activeMode() === "qr") {
    const exists = await qrSession.checkNumber(waId);
    if (exists === false) return res.status(422).json({ error: "This number is not on WhatsApp." });
  }

  const existing = Repo.findContact(waId);
  const contact = Repo.findOrCreateContact(waId, name);
  const convo = Repo.findOrCreateConversation(contact.id);
  res.status(201).json({ contact: { ...contact, display: toDisplayFormat(raw, region) }, conversationId: convo.id, existing: !!existing });
});
