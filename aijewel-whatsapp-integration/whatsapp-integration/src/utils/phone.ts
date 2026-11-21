import { parsePhoneNumberFromString, CountryCode } from "libphonenumber-js";

/**
 * Normalizes any phone input into WhatsApp's expected format: digits only,
 * country code, no leading +. E.g. "+91 98410 12345" -> "919841012345".
 * Returns null if the number isn't valid for the given/detected country.
 */
export function toWhatsAppId(raw: string, defaultCountry: CountryCode = "IN"): string | null {
  const parsed = parsePhoneNumberFromString(raw, defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number.replace("+", "");
}

export function toDisplayFormat(raw: string, defaultCountry: CountryCode = "IN"): string {
  const parsed = parsePhoneNumberFromString(raw, defaultCountry);
  return parsed && parsed.isValid() ? parsed.formatInternational() : raw;
}

export type RegistrationPhone =
  | { ok: true; countryCode: string; national: string; e164: string }
  | { ok: false; error: string };

/** Country code + national number for Cloud API registration. Does not call Meta. */
export function validateRegistrationPhone(countryCode: unknown, phone: unknown): RegistrationPhone {
  const cc = String(countryCode ?? "").replace(/\D/g, "");
  const nationalIn = String(phone ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (!cc) return { ok: false, error: "Enter a country code using digits only, such as 91." };
  if (cc.length > 4) return { ok: false, error: "That country code is too long." };
  if (!nationalIn) return { ok: false, error: "Enter the phone number without the country code." };
  const parsed = parsePhoneNumberFromString("+" + cc + nationalIn);
  if (!parsed || !parsed.isValid() || parsed.countryCallingCode !== cc) {
    return { ok: false, error: "That country code and phone number are not a valid phone number. Check both fields. No OTP was requested." };
  }
  return { ok: true, countryCode: cc, national: String(parsed.nationalNumber), e164: parsed.number.replace("+", "") };
}
