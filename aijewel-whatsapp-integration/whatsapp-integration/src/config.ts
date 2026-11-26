import dotenv from "dotenv";
dotenv.config();

function required(name: string, fallbackOkForMock = false): string {
  const v = process.env[name];
  if (!v && process.env.WHATSAPP_PROVIDER === "meta" && !fallbackOkForMock) {
    // Don't crash on import in mock mode / before .env is filled in;
    // MetaWhatsAppProvider will throw a clear error at call time instead.
    return "";
  }
  return v || "";
}

const clean = (v: string | undefined) => (v || "").trim();

const list = (v: string | undefined) => clean(v).split(",").map((s) => s.trim()).filter(Boolean);

export const config = {
  port: parseInt(process.env.PORT || "4000", 10),

  /** "production" turns on the strict defaults (CORS allow-list only, login required). Anything else = local development. */
  nodeEnv: clean(process.env.NODE_ENV) || "development",

  /** Public HTTPS address of THIS backend (your tunnel / server). Used to show the exact webhook URL for Meta. */
  publicBaseUrl: clean(process.env.PUBLIC_BASE_URL).replace(/\/+$/, ""),
  /** Extra browser origins allowed to call the API (comma separated), besides localhost. */
  corsOrigins: clean(process.env.CORS_ORIGINS).split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean),
  databaseFile: process.env.DATABASE_FILE || "./data/whatsapp.db",

  /**
   * Optional absolute/relative path to the CRM static folder (index.html, js/, css/).
   * When set (or when the default monorepo path exists), Express serves the CRM on the same origin
   * as the API — required for simple production hosting (Render) without ngrok or a second proxy.
   */
  crmStaticDir: clean(process.env.CRM_STATIC_DIR),

  /** Bind address. Containers/PaaS need 0.0.0.0; local default is fine either way. */
  listenHost: clean(process.env.LISTEN_HOST) || "0.0.0.0",

  whatsappProvider: process.env.WHATSAPP_PROVIDER || "mock",

  meta: {
    wabaId: clean(required("META_WABA_ID")),
    phoneNumberId: clean(required("META_PHONE_NUMBER_ID")),
    accessToken: clean(required("META_ACCESS_TOKEN")),
    appSecret: clean(required("META_APP_SECRET")),
    graphApiVersion: clean(process.env.META_GRAPH_API_VERSION) || "v26.0",
    webhookVerifyToken: clean(process.env.META_WEBHOOK_VERIFY_TOKEN),
    /** Public Meta app id. Used only by the separate coexistence signup page. */
    appId: clean(process.env.META_APP_ID),
    /** Public Embedded Signup configuration id. Not an access token. */
    embeddedSignupConfigId: clean(process.env.META_EMBEDDED_SIGNUP_CONFIG_ID),
    /** Optional. Business portfolio id used to pre-select the Business in Embedded Signup when Graph cannot read owner_business_info. */
    businessPortfolioId: clean(process.env.META_BUSINESS_PORTFOLIO_ID),
    businessPortfolioName: clean(process.env.META_BUSINESS_PORTFOLIO_NAME),
    /**
     * Optional Solution Partner path (inactive until enabled AND you approve asset access).
     * Never transfers WABA ownership by itself. Leave empty to keep the direct Cloud API connection.
     */
    solutionPartner: {
      enabled: process.env.META_SOLUTION_PARTNER_ENABLED === "true",
      appId: clean(process.env.META_SOLUTION_PARTNER_APP_ID),
      configId: clean(process.env.META_SOLUTION_PARTNER_CONFIG_ID),
    },
    /** Set after a live Meta check. A saved token string is not treated as authenticated. */
    tokenAuthenticated: false,
    tokenSource: "none" as "none" | "env" | "stored" | "session",
    tokenMessage: "",
  },

  // AI Reply. The key stays on the server — it is never sent to the browser.
  // AI_AUTO_REPLY=true sends an answer to the customer when a new inbound WhatsApp message arrives.
  ai: {
    apiKey: process.env.ANTHROPIC_API_KEY || "",
    model: process.env.AI_MODEL || "claude-sonnet-5-5",
    baseUrl: (process.env.AI_API_BASE || "https://api.anthropic.com").replace(/\/+$/, ""),
    autoReply: process.env.AI_AUTO_REPLY !== "false",
  },

  calling: {
    enabled: process.env.CALLING_ENABLED === "true",
    videoFallbackUrl: process.env.VIDEO_CALL_FALLBACK_URL || "",
  },

  /** Login for the CRM API (JWT). Off by default for local mock testing; REQUIRED in production. */
  auth: {
    required: process.env.AUTH_REQUIRED === "true",
    jwtSecret: process.env.JWT_SECRET || "",
    jwtExpiresMinutes: Math.max(5, parseInt(process.env.JWT_EXPIRES_MINUTES || "480", 10) || 480),
    /** Only used once, to create the first admin when the users table is empty. */
    bootstrapAdminEmail: clean(process.env.ADMIN_EMAIL).toLowerCase(),
    bootstrapAdminPassword: process.env.ADMIN_PASSWORD || "",
    /**
     * When true, POST /api/auth/register creates an agent account (for Meta App Review demos).
     * Keep false in production customer deployments unless you intentionally want open signup.
     */
    allowPublicRegistration: process.env.ALLOW_PUBLIC_REGISTRATION === "true",
    /** Optional Meta App Review demo agent. Created/updated when SEED_META_REVIEWER=true. */
    metaReviewerEmail: clean(process.env.META_REVIEWER_EMAIL).toLowerCase(),
    metaReviewerPassword: process.env.META_REVIEWER_PASSWORD || "",
    metaReviewerName: clean(process.env.META_REVIEWER_NAME) || "Meta Reviewer",
    seedMetaReviewer: process.env.SEED_META_REVIEWER === "true",
  },

  security: {
    /** 32+ random characters. Encrypts the Meta token if it is saved from the CRM screen. */
    encryptionKey: process.env.APP_ENCRYPTION_KEY || "",
    /** Max requests per minute per IP on /api (the webhook is exempt so Meta is never throttled). */
    rateLimitPerMinute: Math.max(10, parseInt(process.env.RATE_LIMIT_PER_MINUTE || "300", 10) || 300),
    loginRateLimitPerMinute: Math.max(3, parseInt(process.env.LOGIN_RATE_LIMIT_PER_MINUTE || "10", 10) || 10),
  },

  /**
   * Safe-testing guard: when set, real WhatsApp messages / calls can ONLY go to these numbers
   * (digits with country code, comma separated). Leave empty to allow any customer.
   */
  sendAllowlist: list(process.env.SEND_ALLOWLIST).map((n) => n.replace(/\D/g, "")).filter(Boolean),

  /** When true, opening a chat in the CRM tells WhatsApp the customer's last message was read (blue ticks). Off by default. */
  sendReadReceipts: process.env.SEND_READ_RECEIPTS === "true",
};

export function graphBaseUrl(): string {
  return `https://graph.facebook.com/${config.meta.graphApiVersion}`;
}

/** The exact URL to paste into Meta App Dashboard > WhatsApp > Configuration > Callback URL ("" until PUBLIC_BASE_URL is set). */
export function webhookUrl(): string {
  const base = config.publicBaseUrl.replace(/\/+$/, "").replace(/\/api\/webhook\/whatsapp$/i, "");
  return base ? `${base}/api/webhook/whatsapp` : "";
}
