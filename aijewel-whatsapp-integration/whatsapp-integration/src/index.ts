import express from "express";
import http from "http";
import path from "path";
import fs from "fs";
import cors from "cors";
import { config, webhookUrl } from "./config";
import { isAllowedOrigin } from "./utils/cors";
import { Repo } from "./db/repo";
import { initRealtime } from "./realtime/socket";
import { whatsappWebhookRouter } from "./webhooks/whatsapp.webhook";
import { conversationsRouter, messagesRouter } from "./routes/conversations.routes";
import { contactsRouter } from "./routes/contacts.routes";
import { callsRouter } from "./routes/calls.routes";
import { leadsRouter } from "./routes/leads.routes";
import { dashboardRouter } from "./routes/dashboard.routes";
import { auditRouter } from "./routes/audit.routes";
import { calendarRouter } from "./routes/calendar.routes";
import { kbRouter } from "./routes/kb.routes";
import { connectionRouter } from "./routes/connection.routes";
import { aiRouter } from "./routes/ai.routes";
import { authRouter } from "./routes/auth.routes";
import { authMiddleware, attachUser, requireRole } from "./auth/auth";
import { ensureBootstrapAdmin, ensureMetaReviewer } from "./auth/bootstrap";
import { securityHeaders, rateLimit } from "./middleware/security";
import { validateMetaConfig } from "./utils/metaConfig";
import { applyStoredConfig, activeMode, resolveMetaAccessToken } from "./connection/state";
import { qrSession } from "./providers/BaileysWhatsAppProvider";
import "./db/db"; // ensure tables exist on boot

applyStoredConfig(); // values saved from the CRM "Connect WhatsApp" screen

// ── Safety checks that must pass before the server starts ──────────────────
function refuseToStart(msg: string): void {
  console.error("\nCannot start: " + msg + "\n");
  process.exit(1);
}
if (config.auth.required && config.auth.jwtSecret.length < 32) {
  refuseToStart("AUTH_REQUIRED=true needs JWT_SECRET with at least 32 random characters in .env.");
}
if (config.nodeEnv === "production" && !config.auth.required) {
  refuseToStart("NODE_ENV=production requires AUTH_REQUIRED=true (the API has no other access control). For local testing leave NODE_ENV unset.");
}
if (config.nodeEnv === "production" && config.corsOrigins.length === 0 && !config.publicBaseUrl) {
  refuseToStart("NODE_ENV=production requires CORS_ORIGINS or PUBLIC_BASE_URL (your permanent HTTPS CRM address, e.g. https://aijewel.onrender.com).");
}
const adminResult = ensureBootstrapAdmin();
if (adminResult === "created") console.log("[auth] first administrator created from ADMIN_EMAIL (you can now remove ADMIN_PASSWORD from .env).");
if (adminResult === "weak-password") console.warn("[auth] ADMIN_PASSWORD is too weak (needs 10+ characters with letters and numbers), so no administrator was created.");
const reviewerResult = ensureMetaReviewer();
if (reviewerResult === "created") console.log("[auth] Meta App Review demo user created from META_REVIEWER_EMAIL.");
if (reviewerResult === "weak-password") console.warn("[auth] META_REVIEWER_PASSWORD is too weak (needs 10+ characters with letters and numbers).");
if (config.auth.required && Repo.countUsers() === 0) console.warn("[auth] AUTH_REQUIRED=true but there are no users yet. Set ADMIN_EMAIL and ADMIN_PASSWORD in .env and restart.");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", process.env.TRUST_PROXY === "true"); // set TRUST_PROXY=true only behind your own reverse proxy

app.use(securityHeaders);

// Browser access: in development localhost / file:// plus anything in CORS_ORIGINS; in production only CORS_ORIGINS.
// Server-to-server calls without an Origin header (including Meta's webhook deliveries) are always allowed.
app.use(
  cors({
    origin: (origin, cb) => (isAllowedOrigin(origin) ? cb(null, true) : cb(new Error("Not allowed by CORS"))),
  })
);

// Meta's webhook: needs the raw bytes to check the X-Hub-Signature-256 signature. Small limit, and NOT rate-limited
// or login-protected (Meta cannot send a login token; the signature check is its protection).
app.use(
  "/api/webhook/whatsapp",
  express.json({
    limit: "2mb",
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
// Only the chat/CSV import routes may receive big bodies (WhatsApp exports can be several MB).
app.use(["/api/conversations/import", "/api/leads/import"], express.json({ limit: "50mb" }));
// Everything else: 1 MB is plenty for normal CRM requests.
app.use(express.json({ limit: "1mb" }));

// Rate limits (in-memory). Login is limited much harder than the rest of the API.
const loginLimiter = rateLimit(config.security.loginRateLimitPerMinute);
const apiLimiter = rateLimit(config.security.rateLimitPerMinute); // one shared instance, so the counters persist between requests
app.use("/api/auth/login", loginLimiter);
app.use("/api/auth/register", loginLimiter);
app.use("/api", (req, res, next) => (req.path.startsWith("/webhook/") ? next() : apiLimiter(req, res, next)));

// Reports only whether things are configured — never any secret value.
app.get("/health", (_req, res) =>
  res.json({
    ok: true,
    provider: activeMode(),
    // "demo" = nothing reaches WhatsApp. "real" = messages go to customers through Meta (or a linked phone).
    integration: activeMode() === "mock" ? "demo" : "real",
    authRequired: config.auth.required,
    sendAllowlistActive: config.sendAllowlist.length > 0,
    database: "connected",
    meta: {
      phoneNumberIdSet: !!config.meta.phoneNumberId,
      accessTokenSet: !!config.meta.accessToken,
      accessTokenAuthenticated: config.meta.tokenAuthenticated === true,
      appSecretSet: !!config.meta.appSecret,
      verifyTokenSet: !!config.meta.webhookVerifyToken,
      publicBaseUrlSet: !!config.publicBaseUrl,
      appIdSet: !!config.meta.appId,
      embeddedSignupConfigIdSet: !!config.meta.embeddedSignupConfigId,
    },
  })
);

// Meta's webhook is mounted BEFORE the login check.
app.use("/api/webhook/whatsapp", whatsappWebhookRouter);

// Login + user management (login itself must be reachable without a token).
app.use("/api/auth", attachUser, authRouter);

// Everything below needs a valid login when AUTH_REQUIRED=true.
app.use("/api", authMiddleware);
app.use("/api/conversations", conversationsRouter);
app.use("/api/messages", messagesRouter);
app.use("/api/contacts", contactsRouter);
app.use("/api/calls", callsRouter);
app.use("/api/leads", leadsRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/audit", auditRouter);
app.use("/api/calendar", calendarRouter);
app.use("/api/kb", kbRouter);
// Changing how WhatsApp is connected (credentials, QR, mode) is administrator-only.
app.use("/api/connection", requireRole("admin"), connectionRouter);
app.use("/api/ai", aiRouter);

// Unknown API paths come back as JSON (the CRM expects JSON, not an HTML error page).
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found." }));

/** Serve the existing CRM static files from the same origin as the API (no UI changes). */
function resolveCrmStaticDir(): string | null {
  const candidates = [
    config.crmStaticDir,
    path.resolve(process.cwd(), "public-crm"),
    path.resolve(process.cwd(), "../../aijewel-crm-demo/aijewel-crm-demo"),
    path.resolve(__dirname, "../../../aijewel-crm-demo/aijewel-crm-demo"),
  ].filter(Boolean) as string[];
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, "index.html"))) return path.resolve(dir);
    } catch {
      /* ignore */
    }
  }
  return null;
}

const crmDir = resolveCrmStaticDir();
if (crmDir) {
  console.log("[crm] serving existing CRM UI from " + crmDir);
  app.use(
    express.static(crmDir, {
      index: false,
      dotfiles: "ignore",
      setHeaders: (res, filePath) => {
        const ext = path.extname(filePath).toLowerCase();
        if (ext === ".html" || ext === ".js" || ext === ".css") res.setHeader("Cache-Control", "no-store");
      },
    })
  );
  app.get("/", (_req, res) => res.sendFile(path.join(crmDir, "index.html")));
} else {
  console.warn("[crm] CRM static folder not found. API-only mode. Set CRM_STATIC_DIR to the folder that contains index.html.");
}

app.use((err: any, _req: any, res: any, _next: any) => {
  if (err && /Not allowed by CORS/.test(err.message)) return res.status(403).json({ error: "This website address is not allowed to use the API. Add it to CORS_ORIGINS in the backend .env." });
  if (err && (err.type === "entity.too.large" || err.status === 413)) return res.status(413).json({ error: "The request is too large." });
  if (err && (err.type === "entity.parse.failed" || err.status === 400)) return res.status(400).json({ error: "The request body is not valid JSON." });
  console.error("[server] unexpected error:", err?.message || err); // message only: never the request headers or body
  res.status(500).json({ error: "Unexpected server error." });
});

process.on("unhandledRejection", (r: any) => console.error("[server] unhandled rejection:", r?.message || r));

const server = http.createServer(app);
initRealtime(server);

resolveMetaAccessToken().then(() => {
  server.listen(config.port, config.listenHost, () => {
    console.log(`AIJewel WhatsApp integration listening on http://${config.listenHost}:${config.port}`);
    console.log(`Provider: ${activeMode()}`);
    // Re-link automatically after a restart if this server was already scanned in.
    if (activeMode() === "qr" && qrSession.hasSavedSession()) qrSession.start().catch(() => {});
    logStartupChecklist();
  });
}).catch((e) => {
  console.error("[meta-auth] token check failed before startup:", e?.message || "unknown error");
  process.exit(1);
});

/** Prints which settings are missing (names only — values are never logged). */
function logStartupChecklist() {
  const mode = activeMode();
  if (mode === "mock") console.log("Integration: DEMO (nothing is sent to WhatsApp)");
  else if (mode === "cloud") console.log("Integration: REAL (Meta WhatsApp Cloud API)");
  else if (qrSession.snapshot().status === "connected") console.log("Integration: REAL (linked phone via QR)");
  else console.log("Integration: QR mode is selected, but no phone is linked. The number is not connected.");
  console.log(config.auth.required ? "Login: required" : "Login: OFF (local development only; set AUTH_REQUIRED=true before real use)");
  if (config.sendAllowlist.length) console.log(`Safe-send guard: ON (${config.sendAllowlist.length} allowed number(s))`);
  if (mode === "cloud" || config.whatsappProvider === "meta") {
    for (const i of validateMetaConfig({ wabaId: config.meta.wabaId, phoneNumberId: config.meta.phoneNumberId, accessToken: config.meta.accessToken, appSecret: config.meta.appSecret, webhookVerifyToken: config.meta.webhookVerifyToken, graphApiVersion: config.meta.graphApiVersion, publicBaseUrl: config.publicBaseUrl, appId: config.meta.appId, embeddedSignupConfigId: config.meta.embeddedSignupConfigId })) {
      if (i.level === "error") console.warn(`[meta-config] ${i.field}: ${i.message}`);
      else console.log(`[meta-config] note ${i.field}: ${i.message}`);
    }
    if (config.meta.accessToken && config.meta.tokenAuthenticated !== true) console.warn("[meta-config] META_ACCESS_TOKEN: " + (config.meta.tokenMessage || "Meta has not accepted the access token. The WhatsApp number is not connected."));
  }
  if (config.meta.appId && config.meta.embeddedSignupConfigId) console.log("Coexistence signup page: configuration is present. Meta approval is not assumed.");
  else console.log("Coexistence signup page needs META_APP_ID and META_EMBEDDED_SIGNUP_CONFIG_ID before it can launch. Demo mode still works.");
  if (mode === "mock") {
    console.log("DEMO MODE: messages are saved but NOT sent to WhatsApp. Set WHATSAPP_PROVIDER=meta and the META_* variables for real messaging.");
    return;
  }
  if (mode === "cloud") {
    const missing: string[] = [];
    if (!config.meta.phoneNumberId) missing.push("META_PHONE_NUMBER_ID");
    if (!config.meta.accessToken) missing.push("META_ACCESS_TOKEN");
    if (!config.meta.appSecret) missing.push("META_APP_SECRET (incoming webhooks are rejected without it)");
    if (!config.meta.webhookVerifyToken) missing.push("META_WEBHOOK_VERIFY_TOKEN");
    if (!config.meta.wabaId) missing.push("META_WABA_ID");
    if (!config.publicBaseUrl) missing.push("PUBLIC_BASE_URL");
    if (missing.length) console.warn("Meta Cloud API mode, but these are not set: " + missing.join(", "));
    else console.log("Meta Cloud API mode: all required settings are present.");
    console.log("Coexistence: this server never registers, deregisters, migrates, or deletes a number that Meta reports as on the WhatsApp Business app.");
    if (process.env.WHATSAPP_PROVIDER === "meta" && Repo.getSetting("wa_mode") && Repo.getSetting("wa_mode") !== "cloud") {
      console.warn(`WHATSAPP_PROVIDER=meta, but the CRM \"Connect WhatsApp\" screen last selected mode \"${Repo.getSetting("wa_mode")}\", which takes priority. Switch it back to the official Cloud API there.`);
    }
  } else {
    console.warn(`Active mode is \"${mode}\" (not the official Meta Cloud API). Incoming webhooks are still processed if Meta sends them.`);
  }
  const url = webhookUrl();
  if (!url) console.log("Webhook URL for Meta: set PUBLIC_BASE_URL, then use <PUBLIC_BASE_URL>/api/webhook/whatsapp");
  else {
    console.log(`Webhook URL to register in Meta App Dashboard: ${url}`);
    if (!url.startsWith("https://")) console.warn("PUBLIC_BASE_URL is not https:// — Meta only accepts public HTTPS webhook URLs.");
  }
}
