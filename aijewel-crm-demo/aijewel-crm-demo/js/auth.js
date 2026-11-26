/* ============================================================
   AIJewel CRM — Browser authentication (login / session / gate)
   Uses backend POST /api/auth/login, /register, /logout, GET /me.
   Token lives in sessionStorage (cleared when the tab closes).
   ============================================================ */

(function () {
  const TOKEN_KEY = "aijewel_api_token";
  const USER_KEY = "aijewel_api_user";

  function apiBase() {
    return String(window.AIJEWEL_API_BASE || "http://localhost:4000").replace(/\/+$/, "");
  }

  function readToken() {
    try {
      const fromConfig = String(window.AIJEWEL_API_TOKEN || "").trim();
      if (fromConfig) return fromConfig;
      return String(sessionStorage.getItem(TOKEN_KEY) || "").trim();
    } catch (e) {
      return String(window.AIJEWEL_API_TOKEN || "").trim();
    }
  }

  function writeSession(token, user) {
    try {
      if (token) sessionStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.removeItem(TOKEN_KEY);
      if (user) sessionStorage.setItem(USER_KEY, JSON.stringify(user));
      else sessionStorage.removeItem(USER_KEY);
    } catch (e) { /* private mode */ }
  }

  function readCachedUser() {
    try {
      const raw = sessionStorage.getItem(USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  async function authFetch(path, opts) {
    const token = readToken();
    const headers = Object.assign(
      { "Content-Type": "application/json" },
      token ? { Authorization: "Bearer " + token } : {},
      (opts && opts.headers) || {}
    );
    if (/ngrok/i.test(apiBase()) || /ngrok/i.test(location.hostname || "")) {
      headers["ngrok-skip-browser-warning"] = "1";
    }
    const res = await fetch(apiBase() + path, Object.assign({}, opts || {}, { headers }));
    let data = null;
    try { data = await res.json(); } catch (e) { /* ignore */ }
    return { ok: res.ok, status: res.status, data, error: (data && data.error) || (!res.ok ? "Request failed (" + res.status + ")." : null) };
  }

  const Auth = {
    authRequired: false,
    registrationOpen: false,
    user: null,
    ready: false,
    backendReachable: false,

    getToken: readToken,

    isAuthenticated() {
      return !!(this.user && readToken());
    },

    /** True when CRM pages must not render until the user signs in. */
    needsLogin() {
      return this.authRequired === true && !this.isAuthenticated();
    },

    async probe() {
      const health = await authFetch("/health");
      this.backendReachable = !!(health.ok && health.data);
      this.authRequired = !!(health.ok && health.data && health.data.authRequired);
      if (!this.backendReachable) {
        this.registrationOpen = false;
        this.user = null;
        this.ready = true;
        return this;
      }
      const me = await authFetch("/api/auth/me");
      if (me.ok && me.data) {
        this.authRequired = me.data.authRequired === true;
        this.registrationOpen = me.data.registrationOpen === true;
        if (me.data.user) {
          this.user = me.data.user;
          writeSession(readToken(), me.data.user);
        } else if (this.authRequired) {
          this.user = null;
          if (!String(window.AIJEWEL_API_TOKEN || "").trim()) writeSession("", null);
        } else {
          this.user = readCachedUser();
        }
      } else if (this.authRequired && readToken()) {
        // Token present but /me failed (expired) — clear session so login is shown.
        this.user = null;
        if (!String(window.AIJEWEL_API_TOKEN || "").trim()) writeSession("", null);
      }
      this.ready = true;
      return this;
    },

    async login(email, password) {
      const r = await authFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: String(email || "").trim(), password: String(password || "") }),
      });
      if (!r.ok || !r.data || !r.data.token) {
        return { ok: false, error: r.error || "Wrong e-mail or password." };
      }
      writeSession(r.data.token, r.data.user);
      this.user = r.data.user;
      return { ok: true, user: r.data.user };
    },

    async register(name, email, password) {
      const r = await authFetch("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name: String(name || "").trim(),
          email: String(email || "").trim(),
          password: String(password || ""),
        }),
      });
      if (!r.ok || !r.data || !r.data.token) {
        return { ok: false, error: r.error || "Could not create the account." };
      }
      writeSession(r.data.token, r.data.user);
      this.user = r.data.user;
      return { ok: true, user: r.data.user };
    },

    async logout() {
      try { await authFetch("/api/auth/logout", { method: "POST", body: "{}" }); } catch (e) { /* ignore */ }
      writeSession("", null);
      this.user = null;
    },
  };

  window.Auth = Auth;
})();
