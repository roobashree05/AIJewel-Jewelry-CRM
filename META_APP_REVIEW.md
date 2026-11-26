# Meta App Review — AIJewel CRM

This guide is for preparing a screen recording and reviewer credentials for Meta App Review / Business Verification. Only demonstrate features that are actually connected and working.

## 1. Enable authentication for the review build

In `aijewel-whatsapp-integration/whatsapp-integration/.env`:

```env
AUTH_REQUIRED=true
JWT_SECRET=replace-with-32-or-more-random-characters
JWT_EXPIRES_MINUTES=480

ADMIN_EMAIL=admin@yourcompany.com
ADMIN_PASSWORD=YourAdminPass1

# Demo agent for Meta reviewers (optional but recommended)
SEED_META_REVIEWER=true
META_REVIEWER_EMAIL=meta.reviewer@aijewel.demo
META_REVIEWER_PASSWORD=<choose-10+-chars-letters-and-numbers>
META_REVIEWER_NAME=Meta Reviewer

# Only if you want the CRM "Create account" tab visible during review
ALLOW_PUBLIC_REGISTRATION=false
```

Restart the backend after saving. The admin is created once when the `users` table is empty. The Meta reviewer agent is created when `SEED_META_REVIEWER=true` and that email does not already exist.

**Put the exact email and password you configured into the Meta App Review notes.** Do not commit real passwords to git.

## 2. What reviewers should see

1. Open the AIJewel CRM website (public HTTPS URL).
2. Sign-in screen appears (CRM pages are hidden until login when `AUTH_REQUIRED=true`).
3. Sign in with the credentials from your App Review notes.
4. Dashboard loads with live backend data.
5. Open **WhatsApp** in the sidebar.
6. Show the connected Cloud API number / status banner (only if Meta reports the number connected — do not fake this).
7. Open a customer conversation and show inbound/outbound messages that already exist.
8. Optionally open **Settings** to show account + WhatsApp provider status, and **Users** if signed in as admin.

## 3. Screen-recording checklist (honest demo only)

| Step | Show | Do not show / invent |
|------|------|----------------------|
| Login | Email/password form, successful redirect | Hardcoded JWT in `config.js` as the primary flow |
| Dashboard | Live leads / stats when online | Claim offline mock data is production Meta data |
| WhatsApp status | Real `Connected` / not-connected text from `/api/connection` | Fake green “connected” when Meta rejects the token |
| Messaging | Real conversations from the database / webhook | Simulated Meta Graph calls in the browser |
| Permissions | Features your app actually requests and uses | Permissions for features you have not built |

## 4. Permissions / features typically demonstrated

Only list permissions in Meta that match this product:

- WhatsApp messaging via Cloud API (send/receive through your backend webhook)
- Webhook subscription for message events
- Business / WABA assets already configured for your portfolio

Do not claim coexistence, calling, or Embedded Signup success in the video unless Meta has actually completed those flows for your number.

## 5. Local run reminder

1. Start backend: `aijewel-whatsapp-integration/whatsapp-integration` → `npm run dev` (or `npm start`).
2. Start CRM HTTPS proxy: `aijewel-crm-demo/aijewel-crm-demo` → `node serve-https.js`.
3. Open the public HTTPS origin used in `PUBLIC_BASE_URL` / App Domains.
4. Sign in, then record.

### Free ngrok “Visit Site” page

Free ngrok tunnels show a one-time browser warning. Click **Visit Site** to reach the CRM Sign-in screen.

- Local testing without that page: open `https://localhost:8080/` (accept the certificate warning).
- Meta webhooks are server-to-server and are not blocked by that HTML warning.
- For a public review URL with no interstitial, use a paid ngrok plan or another HTTPS tunnel that does not inject a warning page.
- Put in App Review notes: “If ngrok shows a warning page, click Visit Site once, then sign in with the credentials below.”

## 6. Security notes for the review deployment

- Keep `AUTH_REQUIRED=true` for the public review URL.
- Restrict `CORS_ORIGINS` to the CRM origin.
- Do not paste long-lived tokens into `js/config.js` for the review build; use the Sign-in screen.
- After review, rotate `META_REVIEWER_PASSWORD` (or disable that user) if the credentials were shared with Meta.
