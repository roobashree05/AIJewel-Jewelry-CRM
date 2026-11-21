/* Local checks for Connect WhatsApp. The server repeats these checks. Nothing here calls Meta. */
(function () {
  function cleanToken(token) {
    let tok = String(token || "").trim();
    if ((tok.charAt(0) === '"' && tok.charAt(tok.length - 1) === '"') || (tok.charAt(0) === "'" && tok.charAt(tok.length - 1) === "'")) tok = tok.slice(1, -1).trim();
    tok = tok.replace(/^bearer\s+/i, "");
    return tok.replace(/\s+/g, "");
  }

  function credentialError(waba, token) {
    const id = String(waba || "").trim();
    const tok = cleanToken(token);
    if (!id || !tok) return "WABA ID and access token are required.";
    if (!/^\d{10,20}$/.test(id)) return "WABA ID must be the numeric WhatsApp Business Account ID from Meta (about 15 digits), not the phone number.";
    if (/["']/.test(tok)) return "The access token contains quotes. Paste the token only.";
    if (tok.length < 20) return "That access token is too short to be a Meta token.";
    return null;
  }

  function phoneError(cc, phone) {
    const country = String(cc || "").replace(/\D/g, "");
    const num = String(phone || "").replace(/\D/g, "").replace(/^0+/, "");
    if (!country) return "Enter a country code using digits only, such as 91.";
    if (country.length > 4) return "That country code is too long.";
    if (!num) return "Enter the phone number without the country code.";
    if (num.length < 6 || num.length > 15) return "That phone number length is not valid. Use digits only, without the country code.";
    return null;
  }

  function otpPinError(otp, pin) {
    const code = String(otp || "").trim();
    const p = String(pin || "").trim();
    if (!/^\d{6}$/.test(code)) return "Enter the 6-digit OTP from the SMS or voice call. Letters are not accepted. Entering it does not verify the number.";
    if (!/^\d{6}$/.test(p)) return "Enter a 6-digit PIN. This is the Cloud API two-step verification PIN you choose. Entering it does not connect the number.";
    return null;
  }

  /** Cloud API OTP is allowed only after the disconnect checkbox is on. */
  function cloudOtpAllowed(cloudOnly) {
    return cloudOnly === true;
  }

  /** Verify needs the checkbox, a requested OTP or an already verified code, and a 6-digit PIN. */
  function verifyReady(state) {
    if (!state || state.busy === true || state.cloudOnly !== true) return false;
    const pinOk = /^\d{6}$/.test(String(state.pin || "").trim());
    if (state.codeVerified === true) return pinOk;
    if (state.otpRequested !== true) return false;
    return pinOk && /^\d{6}$/.test(String(state.otp || "").trim());
  }

  window.WaConnect = { cleanToken: cleanToken, credentialError: credentialError, phoneError: phoneError, otpPinError: otpPinError, cloudOtpAllowed: cloudOtpAllowed, verifyReady: verifyReady };
})();
