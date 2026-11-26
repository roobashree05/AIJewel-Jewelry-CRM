/* ============================================================
   AIJewel CRM — Backend Connection Layer (NEW FILE)
   ------------------------------------------------------------
   Connects the existing WhatsApp / Calls screens to the real
   `whatsapp-integration` backend at http://localhost:4000 when it is
   reachable, using its existing REST API and Socket.IO events exactly
   as already implemented there — nothing on the backend's business
   logic was duplicated or reinvented here.

   If the backend is not running (or CORS/network fails for any
   reason), Backend.online stays false and every screen falls back to
   the original mock/demo data — nothing about the offline experience
   changes. Nothing here touches css/style.css, index.html's layout,
   or any other module's UI.
   ============================================================ */

const API_BASE = String(window.AIJEWEL_API_BASE || "http://localhost:4000").replace(/\/+$/, "");

// Sign-in token: session from Auth.login (sessionStorage) or optional window.AIJEWEL_API_TOKEN override in js/config.js.
function apiToken() {
  if (window.Auth && typeof window.Auth.getToken === "function") {
    const t = window.Auth.getToken();
    if (t) return t;
  }
  try {
    return String(window.AIJEWEL_API_TOKEN || sessionStorage.getItem("aijewel_api_token") || "").trim();
  } catch (e) {
    return String(window.AIJEWEL_API_TOKEN || "").trim();
  }
}

let _authToastShown = false;
function friendlyHttpError(status, serverMsg) {
  if (serverMsg) return serverMsg; // the backend already explains its own errors
  if (status === 401) return "Sign-in required or your session expired. Please sign in again.";
  if (status === 403) return "You do not have permission to do this.";
  if (status === 413) return "The request is too large.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  if (status >= 500) return "The server had a problem (" + status + "). Check the backend window for details.";
  return "Request failed (" + status + ").";
}

async function apiCall(path, opts = {}) {
  try {
    const token = apiToken();
    const headers = Object.assign({ "Content-Type": "application/json" }, token ? { Authorization: "Bearer " + token } : {}, opts.headers || {});
    if (/ngrok/i.test(API_BASE) || (typeof location !== "undefined" && /ngrok/i.test(location.hostname || ""))) headers["ngrok-skip-browser-warning"] = "1";
    const res = await fetch(API_BASE + path, Object.assign({}, opts, { headers }));
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      /* empty/non-JSON body is fine */
    }
    if (res.status === 401 && !_authToastShown) {
      _authToastShown = true;
      if (typeof toast === "function") toast(friendlyHttpError(401, data && data.error));
      if (window.Auth && window.Auth.authRequired && typeof window.onAuthSessionExpired === "function") {
        window.onAuthSessionExpired();
      }
    }
    const serverMsg = data && data.error;
    return { ok: res.ok, status: res.status, data, error: res.ok ? serverMsg : friendlyHttpError(res.status, serverMsg) };
  } catch (networkErr) {
    // Backend not running, CORS blocked, wrong port, etc. — treated the
    // same as "offline" everywhere this is used.
    return { ok: false, status: 0, data: null, error: "Backend unreachable" };
  }
}

// SQLite stores timestamps as UTC "YYYY-MM-DD HH:MM:SS". Mark them as UTC so
// the browser shows them in the user's own time zone (and imported chat
// history shows the same times as on the phone).
function sqlUtcToIso(t) {
  return typeof t === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t) ? t.replace(" ", "T") + "Z" : t;
}

const Backend = {
  online: false,
  provider: "mock",
  _conversations: [],
  _calls: [],
  _socket: null,
  _rt: "connecting", // real-time (Socket.IO) link: connecting | connected | reconnecting
  _everConnected: false,
  _pollTimer: null,

  async init() {
    _authToastShown = false;
    const health = await apiCall("/health");
    if (health.ok && health.data && health.data.authRequired && !apiToken()) {
      // Login gate (Auth) should already be showing; do not load mock CRM as a fake live session.
      this.online = false;
      if (typeof toast === "function") toast("This backend requires sign-in. Please log in to continue.");
    } else if (health.ok) {
      this.online = true;
      this.provider = (health.data && health.data.provider) || "mock";
      await Promise.all([
        this.refreshConversations(),
        this.refreshCalls(),
        this.refreshLeads(),
        this.refreshStats(),
        this.refreshAudit(),
        this.refreshEvents(),
        this.refreshKB(),
        this.refreshConnection(),
        this.refreshAi(),
      ]);
      this._connectSocket();
      if (typeof toast === "function") toast(`Connected to live backend (${this.provider} provider)`);
    } else {
      this.online = false; // stays in the original demo/mock mode
    }
    // Refresh whatever the user is currently looking at, in case it
    // rendered from mock data before this async check finished.
    this.syncModeLabel();
    if (typeof state !== "undefined" && typeof render === "function" &&
        ["whatsapp", "calls", "dashboard", "leads", "leadDetail", "audit", "customers", "calendar", "knowledge", "settings", "users"].includes(state.view)) {
      render();
    }
  },

  syncModeLabel() {
    if (typeof document === "undefined") return;
    const foot = document.querySelector(".sidebar-foot");
    if (!foot) return;
    if (!this.online) {
      foot.innerHTML = "Local Demo · DEMO_MODE=true<br>All providers mocked";
      return;
    }
    const c = this._conn;
    const cloud = c && c.cloud;
    const cloudLinked = !!(c && c.mode === "cloud" && cloud && cloud.authenticated === true && cloud.connected === true);
    const qrLinked = !!(c && c.mode === "qr" && c.qr && c.qr.status === "connected");
    if (cloudLinked) foot.innerHTML = "Live backend · Cloud API connected";
    else if (qrLinked) foot.innerHTML = "Live backend · WhatsApp linked by QR";
    else foot.innerHTML = "Live backend · WhatsApp number not connected";
  },

  isOnline() {
    return this.online;
  },
  providerName() {
    return this.provider;
  },

  _connectSocket() {
    // socket.io client is loaded (see index.html) only from the backend
    // itself; if the backend is offline the script tag simply fails to
    // load and `io` stays undefined — handled gracefully here.
    if (typeof io === "undefined") return;
    try {
      this._socket = io(API_BASE, { transports: ["websocket", "polling"], auth: { token: apiToken() } });
      this._socket.on("connect", () => {
        const wasDown = this._everConnected; // true => this is a RE-connection
        this._everConnected = true;
        this._rt = "connected";
        this._stopPolling();
        // Anything that happened while we were disconnected is gone — reload instead of assuming nothing was missed.
        if (wasDown) this._resync();
      });
      this._socket.on("disconnect", () => {
        this._rt = "reconnecting";
        this._startPolling(); // keep the chat current even while live push is down
      });
      this._socket.on("message:new", (payload) => this._onMessageNew(payload));
      // Delivery / read confirmations coming back from the WhatsApp provider.
      this._socket.on("message:status", (payload) => this._onMessageStatus(payload));
      this._socket.on("wa:status", (payload) => {
        if (this._conn && payload && payload.mode === "qr") this._conn.qr = payload;
        if (typeof window.onWaConnChange === "function") window.onWaConnChange();
      });
      this._socket.on("call:new", () => {
        this.refreshCalls().then(() => {
          if (state.view === "calls") render();
        });
      });
      this._socket.on("call:status", () => {
        this.refreshCalls().then(() => {
          if (state.view === "calls") render();
        });
      });
      ["lead:new", "lead:updated", "lead:deleted", "lead:imported"].forEach((evt) => {
        this._socket.on(evt, () => {
          Promise.all([this.refreshLeads(), this.refreshStats(), this.refreshAudit()]).then(() => {
            if (["leads", "leadDetail", "dashboard", "customers", "audit"].includes(state.view)) render();
          });
        });
      });
    } catch (e) {
      /* real-time is a bonus on top of the REST calls — never fatal */
    }
  },

  // ---- Conversations / WhatsApp ----

  async refreshConversations() {
    const list = await apiCall("/api/conversations");
    if (!list.ok || !Array.isArray(list.data)) return;
    const full = await Promise.all(
      list.data.map(async (c) => {
        const detail = await apiCall("/api/conversations/" + c.id);
        return this._mapConversation(detail.ok ? detail.data : { ...c, messages: [] });
      })
    );
    this._conversations = full;
  },

  _mapMessage(m) {
    return {
      id: m.id,
      from: m.direction === "inbound" ? "customer" : "business",
      text: m.body,
      time: sqlUtcToIso(m.created_at),
      status: m.status,
      error: m.error || null, // why WhatsApp could not deliver it (only for FAILED)
    };
  },

  _mapConversation(c) {
    const msgs = (c.messages || []).map((m) => this._mapMessage(m));
    return {
      leadId: c.id,
      _backendId: c.id,
      name: c.contact_name || c.contact_wa_id,
      shop: "—",
      phone: c.contact_wa_id,
      messages: msgs, // empty list => the WhatsApp page shows "No messages yet"
      unread: c.unread_count || 0,
      callPermissionGranted: false,
    };
  },

  // Redraw the WhatsApp page only if it is the one on screen (render keeps typing focus + scroll position).
  _renderWa() {
    if (typeof state !== "undefined" && state.view === "whatsapp") render();
  },

  // Adds or updates one message in a conversation, keeping true time order and never creating duplicates.
  _upsertMessage(convo, message) {
    const existing = convo.messages.find((x) => x.id === message.id);
    if (existing) { Object.assign(existing, message); return existing; }
    convo.messages.push(message);
    convo.messages.sort((a, b) => new Date(a.time) - new Date(b.time)); // stable: same-second messages keep their order
    return message;
  },

  async _resync() {
    await Promise.all([this.refreshConversations(), this.refreshConnection()]);
    this._renderWa();
  },
  _startPolling() {
    if (this._pollTimer) return;
    // Slow down when Meta rejected the token so we do not fan out /status → Graph retries.
    const tick = () => {
      const bad = this._conn && (this._conn.phase === "credentials_invalid" || (this._conn.cloud && this._conn.cloud.authenticated === false));
      this._resync();
      if (this._pollTimer) {
        clearInterval(this._pollTimer);
        this._pollTimer = setInterval(tick, bad ? 60000 : 10000);
      }
    };
    this._pollTimer = setInterval(tick, 10000);
  },
  _stopPolling() {
    if (this._pollTimer) { clearInterval(this._pollTimer); this._pollTimer = null; }
  },

  // A message arrived (incoming from the customer, or one we sent) — update just that conversation.
  _onMessageNew(p) {
    const convo = p && p.conversationId ? this._conversations.find((c) => c._backendId === p.conversationId) : null;
    if (!convo || !p.message) {
      // First message from a brand-new customer, or a bulk import — reload the list.
      this.refreshConversations().then(() => this._renderWa());
      return;
    }
    const message = this._mapMessage(p.message);
    // The server's copy of a message we just sent replaces our temporary "sending" bubble.
    if (message.from === "business") {
      const i = convo.messages.findIndex((x) => x._pending && x.text === message.text);
      if (i >= 0) convo.messages.splice(i, 1);
    }
    const isNew = !convo.messages.some((x) => x.id === message.id);
    this._upsertMessage(convo, message);
    if (isNew && message.from === "customer") {
      const viewing = typeof state !== "undefined" && state.view === "whatsapp" && state.activeConvo === convo.leadId;
      if (viewing) { convo.unread = 0; this.markRead(convo._backendId); }
      else convo.unread = typeof p.unread === "number" ? p.unread : (convo.unread || 0) + 1;
      this.refreshConnection(); // keeps the "webhook active" label honest
    }
    const i = this._conversations.indexOf(convo);
    if (i > 0) { this._conversations.splice(i, 1); this._conversations.unshift(convo); }
    this._renderWa();
  },

  _onMessageStatus(p) {
    if (!p) return;
    for (const c of this._conversations) {
      const m = c.messages.find((x) => x.id === p.messageId);
      if (m) { m.status = p.status; m.error = p.status === "FAILED" ? (p.error || null) : null; this._renderWa(); return; }
    }
  },

  getConversations() {
    return this._conversations;
  },

  // Shows the outgoing message in the chat immediately (as SENDING), then replaces it with what the
  // server actually stored: SENT (provider accepted it), DEMO (demo mode, not sent) or FAILED.
  // DELIVERED / READ are never set here — they only arrive later from the WhatsApp provider.
  async sendMessage(conversationId, body) {
    const convo = this._conversations.find((c) => c._backendId === conversationId);
    const temp = { id: "tmp-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7), from: "business", text: body, time: new Date().toISOString(), status: "SENDING", _pending: true };
    if (convo) { convo.messages.push(temp); this._renderWa(); }

    const res = await apiCall("/api/messages", {
      method: "POST",
      body: JSON.stringify({ conversationId, body }),
    });

    if (convo) {
      convo.messages = convo.messages.filter((m) => m.id !== temp.id);
      // 201 = the stored message; 502 = provider refused, but the server stored it as FAILED so it stays visible.
      const saved = res.data && (res.ok ? res.data : res.data.message);
      if (saved && saved.id) this._upsertMessage(convo, this._mapMessage(saved));
      // status 0 = never reached the server: nothing was stored, so no bubble is left behind.
      const i = this._conversations.indexOf(convo);
      if (i > 0) { this._conversations.splice(i, 1); this._conversations.unshift(convo); }
      this._renderWa();
    }
    return res;
  },

  // ---- AI Reply (draft by default; send:true auto-sends on WhatsApp) ----

  _ai: null,
  async refreshAi() {
    const r = await apiCall("/api/ai/status");
    if (r.ok) this._ai = r.data;
    return r;
  },
  async aiReply(conversationId, send) {
    return apiCall("/api/ai/reply", { method: "POST", body: JSON.stringify({ conversationId, send: send === true }) });
  },
  async setAiAutoReply(enabled) {
    const r = await apiCall("/api/ai/auto-reply", { method: "POST", body: JSON.stringify({ enabled: enabled === true }) });
    if (r.ok && this._ai) this._ai.autoReply = !!(r.data && r.data.autoReply);
    return r;
  },

  async markRead(conversationId) {
    await apiCall("/api/conversations/" + conversationId + "/read", { method: "POST", body: "{}" });
  },

  async createContact(phone, name, countryCode) {
    const res = await apiCall("/api/contacts", {
      method: "POST",
      body: JSON.stringify({ phone, name, countryCode: countryCode || "IN" }),
    });
    await this.refreshConversations();
    return res;
  },

  // ---- WhatsApp chat export <-> CRM import ----

  // Reads an exported chat file and reports who is in it (no data saved yet).
  async previewChatImport(fileBase64) {
    return apiCall("/api/conversations/import/preview", { method: "POST", body: JSON.stringify({ fileBase64 }) });
  },

  // Loads the exported chat history into a conversation for `phone`.
  async importChat(payload) {
    const res = await apiCall("/api/conversations/import", { method: "POST", body: JSON.stringify(payload) });
    await this.refreshConversations();
    return res;
  },

  // format: "txt" (WhatsApp layout, re-importable) or "csv" (Excel)
  exportChatUrl(conversationId, format) {
    return API_BASE + "/api/conversations/" + conversationId + "/export?format=" + (format || "txt") + "&tz=" + new Date().getTimezoneOffset();
  },

  // ---- WhatsApp connection (QR scan / number + OTP) ----

  _conn: null,

  async refreshConnection() {
    const res = await apiCall("/api/connection/status");
    if (res.ok) this._conn = res.data;
    this.syncModeLabel();
    return res;
  },
  getConnection() {
    return this._conn;
  },
  // Short, honest label for the page header.
  pageStatus() {
    if (!this.isOnline()) return "Mock provider — MockWhatsAppProvider active";
    const c = this._conn;
    const detail = this.waLabel();
    const qrLinked = !!(c && c.mode === "qr" && c.qr && c.qr.status === "connected");
    const cloudLinked = !!(c && c.mode === "cloud" && c.cloud && c.cloud.authenticated === true && c.cloud.connected === true);
    if (qrLinked || cloudLinked) return "Connected — " + detail;
    const names = {
      not_configured: "Not configured",
      credentials_invalid: "Credentials invalid",
      awaiting_authorization: "Awaiting Meta authorization",
      awaiting_otp: "Awaiting OTP",
      otp_verified: "OTP verified",
      registration_pending: "Registration pending",
      not_linked: "Not linked",
      failed: "Failed",
    };
    const phase = c && names[c.phase] ? names[c.phase] : "Not linked";
    return phase + " — " + detail;
  },
  waLabel() {
    const c = this._conn;
    if (!c) return this.provider + " provider";
    let base;
    if (c.mode === "qr") {
      base = c.qr && c.qr.status === "connected" ? "WhatsApp linked by QR · +" + c.qr.phone : "QR mode — not linked yet";
    } else if (c.mode === "cloud" && c.cloud && c.cloud.testNumber) base = "Saved phone is Meta's test number" + (c.cloud.displayPhoneNumber ? " " + c.cloud.displayPhoneNumber : "") + ". The business number is not connected.";
    else if (c.mode === "cloud" && c.cloud && c.cloud.authenticated === true && c.cloud.connected === true) base = "Official Cloud API · " + (c.cloud.displayPhoneNumber || ("ID " + c.cloud.phoneNumberId));
    else if (c.mode === "cloud" && c.cloud && c.cloud.authenticated === true) base = "Meta accepted the token. The business number is not connected.";
    else if (c.mode === "cloud") base = "Cloud API token was not accepted. The number is not connected.";
    else base = "demo mode — messages are NOT really sent";

    // Say exactly what is (and isn't) in place for RECEIVING replies — never imply it works if it can't.
    const inb = c.inbound;
    if (inb) {
      if (c.mode === "mock") base += " · no real customer replies can arrive";
      else if (!inb.ready) base += " · incoming replies NOT active — needs: " + inb.missing.join(", ");
      else if (c.mode === "cloud") {
        base += inb.lastEventAt
          ? " · incoming webhook active (last event " + new Date(inb.lastEventAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + ")"
          : " · waiting for the first webhook event from Meta (register the public HTTPS webhook URL)";
      }
      if (inb.ready && this._rt === "reconnecting") base += " · live updates paused, reconnecting…";
    }
    return base;
  },
  async qrStart() {
    const r = await apiCall("/api/connection/qr/start", { method: "POST", body: "{}" });
    await this.refreshConnection();
    return r;
  },
  async qrLogout() {
    const r = await apiCall("/api/connection/qr/logout", { method: "POST", body: "{}" });
    await this.refreshConnection();
    return r;
  },
  async cloudCredentials(wabaId, accessToken, callingEnabled) {
    const r = await apiCall("/api/connection/cloud/credentials", { method: "POST", body: JSON.stringify({ wabaId, accessToken, callingEnabled }) });
    await this.refreshConnection();
    return r;
  },
  async otpRequest(payload) {
    const r = await apiCall("/api/connection/cloud/otp/request", { method: "POST", body: JSON.stringify(payload) });
    await this.refreshConnection();
    return r;
  },
  async otpVerify(code, pin, confirmCloudOnlyRegistration) {
    const r = await apiCall("/api/connection/cloud/otp/verify", { method: "POST", body: JSON.stringify({ code, pin, confirmCloudOnlyRegistration: confirmCloudOnlyRegistration === true }) });
    await this.refreshConnection();
    await this.refreshConversations();
    return r;
  },

  // ---- Calls ----

  async refreshCalls() {
    const list = await apiCall("/api/calls");
    if (!list.ok || !Array.isArray(list.data)) return;
    this._calls = list.data.map((c) => this._mapCall(c));
  },

  _mapCall(c) {
    const convo = this._conversations.find((x) => x._backendId === c.conversation_id);
    return {
      id: c.id,
      leadId: c.conversation_id,
      customer: convo ? convo.name : c.conversation_id,
      employee: "—",
      date: c.started_at,
      duration: c.duration_seconds || 0,
      type: c.type === "video_fallback" || c.type === "video" ? "Video" : "Manual",
      status: c.status === "ENDED" ? "Completed" : c.status === "FAILED" || c.status === "REJECTED" ? "Missed" : c.status,
      outcome: c.status === "ENDED" ? "Interested" : "No Answer",
      hasRecording: false,
      hasTranscript: false,
      callDirection: c.direction === "customer_initiated" || c.direction === "user_initiated" ? "incoming" : "outgoing",
    };
  },

  getCalls() {
    return this._calls;
  },

  async callReadiness(conversationId) {
    return apiCall("/api/calls/readiness?conversationId=" + encodeURIComponent(conversationId));
  },

  async requestCallPermission(conversationId) {
    return apiCall("/api/calls/permission", { method: "POST", body: JSON.stringify({ conversationId }) });
  },

  async getCall(callId) {
    return apiCall("/api/calls/" + encodeURIComponent(callId));
  },

  async makeCall(conversationId, type, sdp) {
    const res = await apiCall("/api/calls", {
      method: "POST",
      body: JSON.stringify({ conversationId, type, sdp: sdp || "" }),
    });
    await this.refreshCalls();
    return res;
  },

  async reportCallStatus(callId, status, durationSeconds) {
    await apiCall(`/api/calls/${callId}/status`, {
      method: "POST",
      body: JSON.stringify({ status, durationSeconds }),
    });
    await this.refreshCalls();
  },

  // ---- Leads ----

  _leads: [],

  async refreshLeads(search, status) {
    const qs = new URLSearchParams();
    if (search) qs.set("search", search);
    if (status) qs.set("status", status);
    const res = await apiCall("/api/leads" + (qs.toString() ? "?" + qs.toString() : ""));
    if (res.ok && Array.isArray(res.data)) this._leads = res.data.map(mapLead);
    return res;
  },

  getLeads() {
    return this._leads;
  },

  async createLead(payload) {
    const res = await apiCall("/api/leads", { method: "POST", body: JSON.stringify(payload) });
    await this.refreshLeads();
    return res;
  },

  async updateLead(id, payload) {
    const res = await apiCall("/api/leads/" + id, { method: "PUT", body: JSON.stringify(payload) });
    await this.refreshLeads();
    return res;
  },

  async deleteLead(id) {
    const res = await apiCall("/api/leads/" + id, { method: "DELETE" });
    await this.refreshLeads();
    return res;
  },

  async importLeadsCSV(csvText) {
    const res = await apiCall("/api/leads/import", { method: "POST", body: JSON.stringify({ csv: csvText }) });
    await this.refreshLeads();
    return res;
  },

  exportLeadsUrl(search, status) {
    const qs = new URLSearchParams();
    if (search) qs.set("search", search);
    if (status) qs.set("status", status);
    return API_BASE + "/api/leads/export" + (qs.toString() ? "?" + qs.toString() : "");
  },

  // ---- Dashboard / Audit ----

  _stats: null,
  async refreshStats() {
    const res = await apiCall("/api/dashboard/stats");
    if (res.ok) this._stats = res.data;
    return res;
  },
  getStats() {
    return this._stats;
  },

  _audit: [],
  async refreshAudit(limit = 100) {
    const res = await apiCall("/api/audit?limit=" + limit);
    if (res.ok && Array.isArray(res.data)) this._audit = res.data;
    return res;
  },
  getAudit() {
    return this._audit;
  },

  // ---- Calendar ----

  _events: [],
  async refreshEvents() {
    const res = await apiCall("/api/calendar");
    if (res.ok && Array.isArray(res.data)) this._events = res.data.map(mapEvent);
    return res;
  },
  getEvents() {
    return this._events;
  },
  async createEvent(payload) {
    const res = await apiCall("/api/calendar", { method: "POST", body: JSON.stringify(payload) });
    await this.refreshEvents();
    return res;
  },

  // ---- Knowledge Base ----

  _kb: [],
  async refreshKB() {
    const res = await apiCall("/api/kb");
    if (res.ok && Array.isArray(res.data)) this._kb = res.data.map(mapArticle);
    return res;
  },
  getKB() {
    return this._kb;
  },
  async createArticle(payload) {
    const res = await apiCall("/api/kb", { method: "POST", body: JSON.stringify(payload) });
    await this.refreshKB();
    return res;
  },

  // ---- Users (admin API when AUTH is on) ----
  _users: [],
  async refreshUsers() {
    const res = await apiCall("/api/auth/users");
    if (res.ok && Array.isArray(res.data)) this._users = res.data;
    return res;
  },
  getUsers() {
    return this._users;
  },
  async createUser(payload) {
    const res = await apiCall("/api/auth/users", { method: "POST", body: JSON.stringify(payload) });
    if (res.ok) await this.refreshUsers();
    return res;
  },
};

function mapEvent(e) {
  return { id: e.id, leadId: e.lead_id, customer: e.customer_name || "—", shop: e.shop || "—", date: e.event_date, time: e.event_time || "", type: e.type, status: e.status, _backendId: e.id };
}

function mapArticle(k) {
  return { id: k.id, title: k.title, category: k.category, content: k.content, status: k.status, updated: k.updated_at, _backendId: k.id };
}

// Maps a backend lead row (snake_case, tags already JSON-decoded by the
// API) onto the exact shape js/app.js already expects from Store.data.leads
// (camelCase, tags array, etc.) — no frontend view code needs to branch on
// field-naming differences between mock and real data.
function mapLead(l) {
  return {
    id: l.id,
    name: l.name,
    phone: l.phone,
    email: l.email || "",
    shop: l.shop || "-",
    location: l.location || "-",
    source: l.source || "WEBSITE",
    status: l.status || "NEW",
    assignedTo: l.assigned_to || "Unassigned",
    tags: Array.isArray(l.tags) ? l.tags : [],
    notes: l.notes || "",
    lastContact: l.last_contact || l.created_at,
    nextFollowUp: l.next_follow_up || null,
    createdAt: l.created_at,
    _backendId: l.id,
  };
}
