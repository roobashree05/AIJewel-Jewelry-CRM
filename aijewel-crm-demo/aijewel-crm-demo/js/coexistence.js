/* Embedded Signup for a number that must stay on the WhatsApp Business app.
   Launches only with the App ID, configuration ID, and feature type the backend reports.
   Never treats a closed popup or a typed code as a successful connection. */
(function () {
  const API = String(window.AIJEWEL_API_BASE || "http://localhost:4000").replace(/\/+$/, "");
  const setupEl = document.getElementById("coSetup");
  const resultEl = document.getElementById("coResult");
  const button = document.getElementById("coStart");
  const FINISH = "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING";
  let pageSetup = null;
  let code = "";
  let session = null;
  let sending = false;
  let pending = null;

  function token() {
    try { return String(window.AIJEWEL_API_TOKEN || sessionStorage.getItem("aijewel_api_token") || "").trim(); }
    catch (e) { return String(window.AIJEWEL_API_TOKEN || "").trim(); }
  }
  function headers() {
    const h = { "Content-Type": "application/json" };
    const t = token();
    if (t) h.Authorization = "Bearer " + t;
    if (/ngrok/i.test(API) || (typeof location !== "undefined" && /ngrok/i.test(location.hostname || ""))) h["ngrok-skip-browser-warning"] = "1";
    return h;
  }
  function pageSay(text) { if (resultEl) resultEl.textContent = text; }

  async function api(path, opts) {
    const res = await fetch(API + path, Object.assign({ headers: headers() }, opts || {}));
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    return { ok: res.ok, status: res.status, data: data };
  }

  function finish(ok, message) {
    if (pending) {
      const current = pending;
      pending = null;
      current.say(message);
      current.resolve({ ok: ok, message: message });
      return;
    }
    pageSay(message);
  }

  let sdkAppId = "";
  function ensureInit(setup) {
    if (!window.FB || sdkAppId === setup.appId) return;
    window.FB.init({ appId: setup.appId, autoLogAppEvents: true, xfbml: false, version: setup.graphApiVersion });
    sdkAppId = setup.appId;
  }

  function loadSdk(setup) {
    return new Promise(function (resolve, reject) {
      const version = setup.graphApiVersion;
      if (!version || !/^v\d+\.\d+$/.test(version)) {
        reject(new Error("The backend did not provide a Graph API version. Meta was not opened."));
        return;
      }
      const boot = function () {
        ensureInit(setup);
        resolve();
      };
      if (window.FB) { boot(); return; }
      if (document.getElementById("facebook-jssdk")) {
        const previous = window.fbAsyncInit;
        window.fbAsyncInit = function () {
          if (typeof previous === "function" && previous !== boot) previous();
          boot();
        };
        return;
      }
      window.fbAsyncInit = boot;
      const s = document.createElement("script");
      s.id = "facebook-jssdk";
      s.async = true;
      s.defer = true;
      s.crossOrigin = "anonymous";
      s.src = "https://connect.facebook.net/en_US/sdk.js";
      s.onerror = function () { reject(new Error("Could not load the Meta JavaScript SDK. Nothing was changed.")); };
      document.body.appendChild(s);
    });
  }

  const EMPTY = { code: "", event: "", wabaId: "", phoneNumberId: "" };
  let domainNote = "";

  function diag(label, fields) {
    try { console.info("[coexistence] " + label, fields); } catch (e) {}
  }

  function safeText(value) {
    return String(value || "").replace(/\bEAA[A-Za-z0-9]{20,}\b/g, "[redacted]").slice(0, 300);
  }

  /** Meta App Domains rejects localhost, IP addresses, and any name without a top-level domain. */
  function publicHostOk(hostname) {
    const host = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
    if (!host || host === "localhost" || host === "127.0.0.1" || host === "::1") return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
    const labels = host.split(".");
    if (labels.length < 2) return false;
    return /^[a-z]{2,24}$/.test(labels[labels.length - 1]);
  }

  function pageHost(page) {
    try { return new URL(page && page.origin || "").hostname; } catch (e) { return ""; }
  }

  function hostAccepted(page) {
    return !!(page && page.protocol === "https:" && publicHostOk(pageHost(page)));
  }

  /** Exact Meta dashboard entries for this page. Does not open Meta and does not select a business. */
  function redirectHint(page) {
    const origin = (page && page.origin) || "this page";
    const host = pageHost(page);
    if (!publicHostOk(host)) {
      return " Meta rejects \"" + (host || "this host") + "\" in App Domains. The value must contain a top-level domain (such as .com, .org, or .dev) directly after its name. Do not enter localhost. Open the CRM at the public HTTPS address, then set App Domains and Allowed domains for the JavaScript SDK to that hostname, and set the Website and Valid OAuth Redirect URIs to that origin with a trailing slash. The number was not marked connected. Nothing was registered.";
    }
    const name = host || "this page's hostname";
    return " Add " + origin + "/ to Valid OAuth Redirect URIs. In Allowed domains for the JavaScript SDK enter only " + name + ". Remove any value that starts with https://. Set Log in with the JavaScript SDK to Yes. In App settings > Basic, set App Domains to " + name + ". If Facebook says this app was previously linked, choose Edit settings and select the Business portfolio. Continue finishes reentry with an empty selected_business_id and opens the blank cancel page. The number was not marked connected. Nothing was registered.";
  }

  /**
   * Empty string means App Domains and the Website URL do not block this click.
   * A confirmed empty setting stops Facebook before it can open the cancel page.
   * Unknown (null) does not block, because the read itself failed.
   */
  function assetBlocker(info, page) {
    if (!info) return "";
    const origin = (page && page.origin) || "this page";
    let host = "";
    try { host = new URL(origin).hostname; } catch (e) { host = ""; }
    const name = host || "this page's hostname";
    const domains = info.appDomains;
    const lines = [];
    if (!publicHostOk(host)) {
      return redirectHint(page).replace(/^\s/, "");
    }
    if (Array.isArray(domains) && domains.length === 0) {
      lines.push("Meta reports App Domains is empty for app " + (info.appId || "") + ".");
      if (info.websiteUrlSet === false) lines.push("Meta reports the Website URL is empty.");
    } else if (Array.isArray(domains) && host && !domains.some(function (d) { return d === host || host.endsWith("." + d); })) {
      lines.push("Meta App Domains (" + domains.join(", ") + ") does not include " + host + ".");
    }
    if (!lines.length) return "";
    return lines.join(" ") + " Facebook was not opened. In App settings > Basic, set App Domains to " + name + " and set the Website to " + origin + "/. Then add " + origin + "/ to Valid OAuth Redirect URIs and add " + name + " to Allowed domains for the JavaScript SDK. Log in as the Business admin and choose Edit settings if Facebook says this app was previously linked. The number was not marked connected. Nothing was registered.";
  }

  /** Facebook Login uses the current page, without the hash, as redirect_uri. Strict mode allows only the site root. */
  function oauthRedirect(page) {
    if (!page || !page.origin) return "";
    try {
      if (page.href) {
        const u = new URL(page.href);
        u.hash = "";
        const path = u.pathname || "/";
        return u.origin + path + (u.search || "");
      }
    } catch (e) {}
    return page.origin + "/";
  }

  /** Empty string means the click may open Meta. HTTP never may: Meta cancels before the Business picker. */
  function launchBlocker(page) {
    if (page && page.protocol === "https:" && publicHostOk(pageHost(page))) {
      const redirect = oauthRedirect(page);
      const exact = page.origin + "/";
      if (redirect && redirect !== exact) {
        return "Facebook Login would send " + redirect + " as the redirect URI. Strict mode allows only " + exact + ". Open that address, with no extra path or query. Allowed domains for the JavaScript SDK must be " + pageHost(page) + " with no https://. Log in with the JavaScript SDK must be Yes. The Business picker does not open from this address, so selected_business_id stays empty. The number was not marked connected. Nothing was registered.";
      }
      return "";
    }
    if (page && page.protocol === "https:") return "Meta cannot use " + (page.origin || "this page") + " as an App Domain." + redirectHint(page);
    const origin = (page && page.origin) || "this page";
    return "Meta cannot show the Business portfolio picker from " + origin + ". Facebook Login for Business only completes Embedded Signup on an HTTPS page. From this address Meta opens facebook.com/dialog/oauth/business/cancel/ with an empty selected_business_id and returns no authorization code."
      + domainNote
      + " Close any open Facebook tab. Open this CRM with HTTPS, add that exact origin to Valid OAuth Redirect URIs, and add the hostname to Allowed Domains for the JavaScript SDK. In App settings > Basic, set App Domains. The number was not marked connected. Nothing was registered.";
  }

  /** Decides whether the two Meta signals are enough to exchange a code. Never treats a missing signal as success. */
  function decide(state, signal) {
    const next = {
      code: state && state.code || "",
      event: state && state.event || "",
      wabaId: state && state.wabaId || "",
      phoneNumberId: state && state.phoneNumberId || "",
      businessId: state && state.businessId || "",
    };
    if (signal.type === "code") next.code = String(signal.code || "");
    if (signal.type === "session") {
      next.event = String(signal.event || "");
      next.wabaId = String(signal.wabaId || "");
      next.phoneNumberId = String(signal.phoneNumberId || "");
      next.businessId = String(signal.businessId || "");
    }
    if (signal.type === "closed") {
      return { state: EMPTY, action: "fail", message: "Facebook refused the JavaScript SDK login, so no authorization code was returned. In developers.facebook.com open the app, then Facebook Login for Business > Settings, and set Log in with the JavaScript SDK to Yes. Set Client OAuth Login and Web OAuth Login to Yes as well. Close the Facebook tab and use Retry. The number was not marked connected. Nothing was registered." };
    }
    if (signal.type === "cancel") {
      const step = signal.step ? " Meta abandoned the flow at " + signal.step + "." : "";
      const codeNote = signal.errorCode ? " Meta error code " + signal.errorCode + "." : "";
      const detail = signal.message ? " " + signal.message : "";
      return { state: EMPTY, action: "fail", message: "Facebook closed signup before a Business portfolio was selected, so no authorization code was returned." + step + codeNote + detail + " The Facebook address facebook.com/dialog/oauth/business/cancel/ with an empty selected_business_id means the Business picker never opened. Close that tab. The number was not marked connected. Nothing was registered." };
    }
    if (signal.type === "error") return { state: EMPTY, action: "fail", message: signal.message || "Meta reported an error. The number was not marked connected." };
    if (next.event && next.event !== FINISH) {
      return { state: EMPTY, action: "fail", message: "Meta returned " + next.event + ", which is not the Business App coexistence finish. Nothing was registered." };
    }
    if (signal.type === "timeout") {
      if (next.code && !next.event) {
        const heard = lastSignupNotice
          ? " " + lastSignupNotice
          : ignoredFacebookMessages
            ? " Facebook sent " + ignoredFacebookMessages + " other message" + (ignoredFacebookMessages === 1 ? "" : "s") + ". None was FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING."
            : " No WhatsApp signup session message arrived from Facebook.";
        return { state: EMPTY, action: "fail", message: "Facebook returned a login code, but it did not send FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING. The code was not exchanged. The number was not marked connected. Nothing was registered." + heard + " In Allowed Domains for the JavaScript SDK enter only the hostname, with no https:// and no trailing slash. The Embedded Signup configuration must use WhatsApp Business App onboarding, and the Facebook window must finish with the Business selected." };
      }
      if (next.event === FINISH && !next.code) return { state: EMPTY, action: "fail", message: "Meta finished coexistence signup but did not return an authorization code. The number was not marked connected." };
      return { state: EMPTY, action: "fail", message: "Facebook did not finish signup, so the wait was stopped. No authorization code was returned. If a Facebook tab is still open, it is the cancel page: log in as the Business admin, select the Business, close that tab, and use Retry. The number was not marked connected. Nothing was registered." };
    }
    if (next.code && next.event === FINISH) {
      if (!/^\d{10,20}$/.test(next.wabaId)) {
        return { state: EMPTY, action: "fail", message: "Meta sent the Business App finish event but did not return the selected Business account. The authorization code was not exchanged. Use Retry and select the Business. The number was not marked connected. Nothing was registered." };
      }
      const expectedBusiness = String(signal.expectedBusinessId || "").replace(/\D/g, "");
      if (expectedBusiness && next.businessId && next.businessId !== expectedBusiness) {
        return { state: EMPTY, action: "fail", message: "Facebook finished signup for a different Business portfolio. Select AIJewel and use Retry. The authorization code was not exchanged. The number was not marked connected. Nothing was registered." };
      }
      const expectedWaba = String(signal.expectedWabaId || "").replace(/\D/g, "");
      if (expectedWaba && next.wabaId !== expectedWaba) {
        return { state: EMPTY, action: "fail", message: "Facebook returned a different WhatsApp account. Select the AIJewel account for this business number and use Retry. The authorization code was not exchanged. The number was not marked connected. Nothing was registered." };
      }
      return { state: next, action: "exchange", message: "" };
    }
    return { state: next, action: "wait", message: "" };
  }

  async function sendWhenReady(done) {
    if (sending || !code || !session || session.event !== FINISH) return;
    if (!/^\d{10,20}$/.test(String(session.waba_id || ""))) {
      done(false, "Meta did not return the selected Business account. The authorization code was not exchanged. Use Retry and select the Business. The number was not marked connected. Nothing was registered.");
      return;
    }
    sending = true;
    const body = { code: code, event: session.event, wabaId: session.waba_id || "", phoneNumberId: session.phone_number_id || "", businessId: session.business_id || "" };
    code = "";
    const say = pending ? pending.say : pageSay;
    say("Checking with Meta whether this number is on both the Business app and Cloud API. The number is not marked connected yet.");
    try {
      const res = await api("/api/connection/cloud/coexistence/complete", { method: "POST", body: JSON.stringify(body) });
      session = null;
      if (!res.ok || !res.data || res.data.verified !== true || res.data.isOnBizApp !== true || String(res.data.platformType || "").toUpperCase() !== "CLOUD_API") {
        done(false, (res.data && res.data.error) || "Signup was not completed. Your number was not registered.");
        return;
      }
      const d = res.data;
      const phone = d.displayPhoneNumber || d.phoneNumberId || "the business number";
      let msg = "Meta confirmed coexistence for " + phone + ". is_on_biz_app=true, platform_type=CLOUD_API. " + (d.note || "");
      if (d.subscribeError) msg += " Webhook subscribe failed: " + d.subscribeError;
      done(true, msg);
    } catch (e) {
      session = null;
      done(false, "The backend could not be reached. Nothing was changed.");
    } finally {
      sending = false;
    }
  }

  function fromFacebook(origin) {
    try {
      const host = new URL(origin).hostname;
      return host === "facebook.com" || host.endsWith(".facebook.com");
    } catch (e) { return false; }
  }
  let applySignal = function () {};
  let lastSignupNotice = "";
  let ignoredFacebookMessages = 0;
  let expectedBusinessId = "";
  let expectedWabaId = "";
  function safeId(value) {
    const text = String(value || "");
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(text) || /^EAA/.test(text)) return "";
    return text;
  }
  function describeFacebookMessage(raw, origin) {
    let host = "";
    try { host = new URL(origin).hostname; } catch (e) {}
    const from = host || "facebook.com";
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const keys = Object.keys(raw).filter(function (key) { return /^[A-Za-z0-9_]{1,40}$/.test(key); }).slice(0, 12);
      return "Facebook message from " + from + " was an object. type=" + (safeId(raw.type) || "none") + " event=" + (safeId(raw.event) || "none") + " keys=" + (keys.join(",") || "none") + ".";
    }
    if (typeof raw !== "string") return "Facebook message from " + from + " had type " + (raw === null ? "null" : typeof raw) + ".";
    const text = raw.trim();
    let urlHost = "";
    try { if (/^https?:\/\//i.test(text)) urlHost = new URL(text).hostname; } catch (e) {}
    const names = [];
    if (text.indexOf("=") >= 0 && text.length < 8000) {
      text.split(/[?&#]/).forEach(function (part) {
        const name = part.split("=")[0];
        if (/^[A-Za-z0-9_]{1,40}$/.test(name) && names.indexOf(name) < 0) names.push(name);
      });
    }
    const listed = names.slice(0, 12).join(",");
    const loginChannel = ["cb", "relation", "frame", "code"].every(function (name) { return names.indexOf(name) >= 0; });
    if (loginChannel) return "Facebook message from " + from + " is the login channel, not the WhatsApp signup result. Field names: " + listed + ". It did not contain FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING.";
    return "Facebook message from " + from + " was a string of length " + text.length + (urlHost ? " linking to " + urlHost : "") + (listed ? ". Field names: " + listed : "") + ". It did not contain the Business App finish event.";
  }
  function signupWaitMs(state) {
    if (state && state.event === FINISH && !state.code) return 12000;
    return 300000;
  }
  function tryJson(text) {
    try { return JSON.parse(text); } catch (e) { return null; }
  }
  function unwrapSignup(raw) {
    if (!raw) return null;
    if (typeof raw === "object") return Array.isArray(raw) ? null : raw;
    if (typeof raw !== "string") return null;
    let text = raw.replace(/^\uFEFF/, "").trim().replace(/^for\s*\(;;\);\s*/, "");
    const direct = tryJson(text);
    if (direct && typeof direct === "object" && !Array.isArray(direct)) return direct;
    try { text = decodeURIComponent(text); } catch (e) {}
    const decoded = tryJson(text);
    if (decoded && typeof decoded === "object" && !Array.isArray(decoded)) return decoded;
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const inner = tryJson(text.slice(start, end + 1));
      if (inner && typeof inner === "object" && !Array.isArray(inner)) return inner;
    }
    return null;
  }
  function signupInfo(data) {
    let info = data && data.data;
    if (typeof info === "string") info = unwrapSignup(info);
    return info && typeof info === "object" && !Array.isArray(info) ? info : {};
  }
  function parseSignupMessage(raw) {
    const data = unwrapSignup(raw);
    if (!data) {
      if (typeof raw === "string" && (raw.indexOf("WA_EMBEDDED_SIGNUP") >= 0 || raw.indexOf("FINISH_WHATSAPP") >= 0)) return { unreadable: true };
      return null;
    }
    const info = signupInfo(data);
    const type = String(data.type || info.type || "");
    const eventName = String(data.event || info.event || "");
    const known = type === "WA_EMBEDDED_SIGNUP" || eventName === FINISH || eventName === "FINISH" || eventName === "CANCEL" || eventName === "ERROR";
    if (!known) {
      if (safeId(type) || safeId(eventName)) {
        return { unrecognized: true, type: safeId(type), event: safeId(eventName), wabaId: "", phoneNumberId: "", businessId: "", hasBusiness: false, step: "", errorCode: "", message: "" };
      }
      return null;
    }
    const wabaId = String(info.waba_id || info.wabaId || "").replace(/\D/g, "");
    const phoneNumberId = String(info.phone_number_id || info.phoneNumberId || "").replace(/\D/g, "");
    const businessId = String(info.business_id || info.businessId || "").replace(/\D/g, "");
    return {
      type: type,
      event: eventName,
      wabaId: wabaId,
      phoneNumberId: phoneNumberId,
      businessId: businessId,
      hasBusiness: !!businessId,
      step: info.current_step || "",
      errorCode: info.error_code ? String(info.error_code) : "",
      message: safeText(info.error_message || info.message),
    };
  }
  function rememberNotice(text) {
    lastSignupNotice = safeText(text).replace(/\b\d{20,}\b/g, "[redacted]").slice(0, 180);
    diag("Meta session notice", { notice: lastSignupNotice, hasCode: false });
  }
  window.addEventListener("message", function (event) {
    if (!fromFacebook(event.origin)) return;
    const parsed = parseSignupMessage(event.data);
    if (!parsed) {
      ignoredFacebookMessages += 1;
      rememberNotice(describeFacebookMessage(event.data, event.origin));
      diag("ignored facebook message", { notice: lastSignupNotice, hasCode: false });
      return;
    }
    if (parsed.unrecognized) {
      ignoredFacebookMessages += 1;
      rememberNotice("Facebook message type " + (parsed.type || "none") + ", event " + (parsed.event || "none") + ". It is not FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING.");
      diag("Meta session event", { event: parsed.event || "", type: parsed.type || "", hasCode: false });
      return;
    }
    if (parsed.unreadable) {
      rememberNotice("Facebook sent a signup message that could not be read. The code was not exchanged.");
      return;
    }
    if (parsed.event === "CANCEL" || parsed.event === "ERROR") {
      diag("Meta session event", { event: parsed.event, currentStep: parsed.step || "", errorCode: parsed.errorCode || "", hasWaba: !!parsed.wabaId, hasBusiness: !!parsed.hasBusiness, hasCode: false });
      if (parsed.event === "ERROR") {
        applySignal({ type: "error", message: parsed.message || "Meta reported an error during signup. The number was not marked connected." });
        return;
      }
      applySignal({ type: "cancel", step: parsed.step || "", errorCode: parsed.errorCode || "", message: parsed.message });
      return;
    }
    if (parsed.event) {
      diag("Meta session event", { event: parsed.event, hasWaba: !!parsed.wabaId, hasBusiness: !!parsed.hasBusiness, hasPhone: !!parsed.phoneNumberId, hasCode: false });
      rememberNotice("Facebook session event " + parsed.event + ". Business portfolio " + (parsed.businessId ? "present" : "missing") + ". WhatsApp account " + (parsed.wabaId ? "present" : "missing") + ".");
      applySignal({ type: "session", event: parsed.event, wabaId: parsed.wabaId, phoneNumberId: parsed.phoneNumberId, businessId: parsed.businessId });
    }
  });

  function start(setup, say) {
    return new Promise(function (resolve) {
      code = "";
      session = null;
      sending = false;
      lastSignupNotice = "";
      ignoredFacebookMessages = 0;
      expectedBusinessId = String(setup && setup.businessPortfolioId || "").replace(/\D/g, "");
      expectedWabaId = String(setup && setup.wabaId || "").replace(/\D/g, "");
      pending = { say: typeof say === "function" ? say : pageSay, resolve: resolve };
      let settled = false;
      let timer = null;
      let nudge = null;
      let hardStop = null;
      let current = { code: "", event: "", wabaId: "", phoneNumberId: "" };
      function done(ok, message) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(nudge);
        clearTimeout(hardStop);
        code = "";
        session = null;
        applySignal = null;
        if (!ok && message && /selected_business_id|did not finish signup|closed signup/.test(message) && message.indexOf("Valid OAuth Redirect URIs") < 0) {
          message += redirectHint(typeof location !== "undefined" ? location : null);
          if (domainNote && message.indexOf(domainNote) < 0) message += domainNote;
        }
        finish(ok, message);
      }
      function remember(next) {
        current = next;
        code = next.code || "";
        session = next.event ? { event: next.event, waba_id: next.wabaId, phone_number_id: next.phoneNumberId, business_id: next.businessId } : null;
      }
      function apply(signal) {
        if (settled || sending) return;
        const result = decide(current, Object.assign({ expectedBusinessId: expectedBusinessId, expectedWabaId: expectedWabaId }, signal));
        remember(result.state);
        if (result.action === "fail") { done(false, result.message); return; }
        if (result.action === "exchange") { clearTimeout(timer); sendWhenReady(done); return; }
        if (result.state.code && !result.state.event && pending && pending.say) {
          pending.say("Facebook Login returned a code. Still waiting for FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING. In the Facebook window, select the AIJewel Business and finish. The code has not been exchanged. The number is not connected.");
        }
        clearTimeout(timer);
        timer = setTimeout(function () { apply({ type: "timeout" }); }, signupWaitMs(current));
      }
      function openLogin() {
        ensureInit(setup);
        window.FB.login(function (response) {
          const next = response && response.authResponse && response.authResponse.code;
          diag("Meta login callback", {
            status: (response && response.status) || "",
            hasCode: !!next,
            appId: setup.appId,
            configId: setup.configId,
            featureType: "whatsapp_business_app_onboarding",
            origin: (typeof location !== "undefined" && location.origin) || ""
          });
          if (!next) { apply({ type: "closed" }); return; }
          apply({ type: "code", code: String(next) });
        }, {
          config_id: setup.configId,
          response_type: "code",
          override_default_response_type: true,
          extras: {
            setup: /^\d{8,20}$/.test(expectedBusinessId) ? { business: { id: expectedBusinessId } } : {},
            featureType: "whatsapp_business_app_onboarding",
            sessionInfoVersion: "3"
          }
        });
      }
      applySignal = apply;
      if (!setup || setup.ready !== true || !setup.appId || !setup.configId || setup.featureType !== "whatsapp_business_app_onboarding") {
        const missing = (setup && setup.missing) || [];
        done(false, "Coexistence is not configured, so Meta was not opened." + (missing.length ? " Missing: " + missing.join(", ") + "." : ""));
        return;
      }
      if (setup.secretUsable !== true) {
        done(false, "META_APP_SECRET is not a 32-character hex App secret, so Meta was not opened. In App Dashboard go to App settings > Basic > App secret and replace the value in the backend .env, then restart. Nothing was registered.");
        return;
      }
      const blocked = launchBlocker(typeof location !== "undefined" ? location : null);
      if (blocked) {
        diag("signup stopped before Meta opened", { reason: "page is not https", origin: (typeof location !== "undefined" && location.origin) || "", appId: setup.appId, configId: setup.configId, featureType: setup.featureType, hasCode: false });
        done(false, blocked);
        return;
      }
      function openAfterAssetCheck(info) {
        if (settled) return;
        const assets = assetBlocker(info, typeof location !== "undefined" ? location : null);
        if (assets) {
          diag("signup stopped before Meta opened", { reason: "app settings incomplete", origin: (typeof location !== "undefined" && location.origin) || "", appId: setup.appId, configId: setup.configId, featureType: setup.featureType, hasCode: false });
          done(false, assets);
          return;
        }
        beginLogin();
      }
      function beginLogin() {
        // FB.login often never calls back on the blank cancel page — do not leave the CRM stuck on Waiting.
        nudge = setTimeout(function () {
          if (settled || !pending) return;
          pending.say("Facebook has not confirmed the connection. If a Facebook tab is open, log in as the Business admin and select the Business portfolio. A cancel page means no code was returned. Close that tab, or press Stop wait / Retry. The number is not connected. Nothing was registered.");
        }, 8000);
        hardStop = setTimeout(function () {
          if (settled) return;
          apply({ type: "timeout" });
        }, 10000);
        if (window.FB) {
          apply({ type: "waiting" });
          openLogin();
        } else {
          loadSdk(setup).then(function () {
            if (settled) return;
            apply({ type: "waiting" });
            openLogin();
          }).catch(function (e) {
            done(false, (e && e.message) || "Could not load Meta. Allow popups and use Retry. Nothing was changed.");
          });
        }
      }
      api("/api/connection/cloud/coexistence/setup").then(function (res) {
        const info = res && res.data;
        if (info && Array.isArray(info.appDomains)) {
          domainNote = info.appDomains.length === 0
            ? " Meta reports App Domains is empty for app " + (info.appId || setup.appId || "") + "."
            : " Meta App Domains: " + info.appDomains.join(", ") + ".";
        }
        openAfterAssetCheck(info);
      }).catch(function () { openAfterAssetCheck(null); });
    });
  }

  function prepare(setup) {
    api("/api/connection/cloud/coexistence/setup").then(function (res) {
      const domains = res.data && res.data.appDomains;
      if (Array.isArray(domains) && domains.length === 0) domainNote = " Meta reports App Domains is empty for app " + ((res.data && res.data.appId) || (setup && setup.appId) || "") + ".";
      else if (Array.isArray(domains) && domains.length) domainNote = " Meta App Domains: " + domains.join(", ") + ".";
    }).catch(function () {});
    if (!setup || setup.ready !== true || setup.secretUsable !== true || !setup.appId) return;
    if (window.FB) { ensureInit(setup); return; }
    loadSdk(setup).catch(function () {});
  }

  function cancelWait(reason) {
    if (!pending) return false;
    if (typeof applySignal === "function") {
      applySignal({ type: "timeout" });
      return true;
    }
    finish(false, reason || "Coexistence wait was stopped. No authorization code was returned. The number was not marked connected. Nothing was registered.");
    return true;
  }

  window.AIJewelCoexistence = { start: start, cancelWait: cancelWait, decide: decide, prepare: prepare, launchBlocker: launchBlocker, assetBlocker: assetBlocker, redirectHint: redirectHint, hostAccepted: hostAccepted, parseSignupMessage: parseSignupMessage, describeFacebookMessage: describeFacebookMessage, signupWaitMs: signupWaitMs };

  if (!button || !setupEl) return;

  button.addEventListener("click", function () {
    pageSay("");
    start(pageSetup, pageSay);
  });

  api("/api/connection/cloud/coexistence/setup").then(function (res) {
    if (!res.ok || !res.data) {
      setupEl.textContent = "The backend is not available, so this page cannot start signup. The CRM demo still works from the home page.";
      return;
    }
    pageSetup = res.data;
    if (!pageSetup.ready) {
      const steps = (pageSetup.steps || []).join(" ");
      setupEl.textContent = "The server is missing " + (pageSetup.missing || []).join(", ") + ". " + steps + " Meta must also approve this app as a Solution Partner or Tech Provider. This page cannot confirm that approval. No number was changed.";
      return;
    }
    setupEl.textContent = "The server has an App ID and Embedded Signup configuration ID. Meta approval and a successful status check are still required. This does not register or disconnect the mobile app. Webhook: " + (pageSetup.webhookUrl || "set PUBLIC_BASE_URL first") + ".";
    button.disabled = false;
  }).catch(function () {
    setupEl.textContent = "The backend is not available, so this page cannot start signup. The CRM demo still works from the home page.";
  });
})();
