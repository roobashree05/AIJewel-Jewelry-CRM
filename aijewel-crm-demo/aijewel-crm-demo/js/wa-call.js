/* Decides whether a customer voice button may ask the browser for an SDP offer.
   A missing permission or a Meta calling status other than ENABLED never starts a call. */
(function (root) {
  function decideCallClick(readiness) {
    const ready = readiness || {};
    if (ready.canCall === true) return { action: "offer", message: "" };
    if (ready.permissionRequestAllowed === true) return { action: "permission", message: ready.blocker || "Ask the customer for call permission before placing a WhatsApp call." };
    return { action: "stop", message: ready.blocker || "No WhatsApp call was placed." };
  }
  root.WaCall = { decideCallClick: decideCallClick };
})(typeof window !== "undefined" ? window : globalThis);
