# AIJewel CRM — Real Meta WhatsApp Cloud API: setup, deploy, test

**Status: NOT yet verified against a live Meta account.** Offline tests cover the webhook, send path, and
configuration checks. Real WhatsApp delivery is only proven once you complete section 5 with your own
credentials and `npm run check:meta` passes.

## 1. Install and run

```bash
cd whatsapp-integration
npm install
cp .env.example .env        # then fill in .env (section 2)
npm run test:webhook        # offline logic tests (should print 48 passed, 0 failed)
npm run check:meta          # checks your REAL credentials against Meta (sends no message)
npm run dev                 # or: npm run build && npm start
```
Needs **Node.js 22.13+** (the project uses Node's built-in `node:sqlite`; 22.5–22.12 need `--experimental-sqlite`).
Open the CRM from `aijewel-crm-demo/` (e.g. `npx serve aijewel-crm-demo -l 8080`). The WhatsApp page header
says "demo mode — messages are NOT really sent" until the backend runs in Cloud API mode.

## 2. Environment variables (`whatsapp-integration/.env`)

| Variable | Where to get it |
|---|---|
| `WHATSAPP_PROVIDER=meta` | `meta` = real, `mock` = demo (nothing sent) |
| `META_WABA_ID` | Meta App Dashboard > WhatsApp > API Setup |
| `META_PHONE_NUMBER_ID` | Same page — the long ID, not the phone number |
| `META_ACCESS_TOKEN` | Permanent System User token (see 3a). The 24-hour test token expires. |
| `META_APP_SECRET` | App settings > Basic > App secret (verifies webhook signatures and exchanges the coexistence code) |
| `META_APP_ID` | Public App ID. Required only for the separate coexistence signup page |
| `META_EMBEDDED_SIGNUP_CONFIG_ID` | Facebook Login for Business > Embedded Signup configuration ID. Public. Required only for that page. Creating it does not prove Meta approved coexistence |
| `META_GRAPH_API_VERSION` | `v26.0` (the code default). Use `v26.0`, not `v21.0` |
| `META_WEBHOOK_VERIFY_TOKEN` | Any random string you choose (16+ characters); enter the same text in Meta |
| `PUBLIC_BASE_URL` | Public HTTPS address of this backend, no trailing slash. Replace the sample host in `.env.example` |
| `APP_ENCRYPTION_KEY` | 16+ random characters you generate. Required so a coexistence business token survives a restart |
| `ANTHROPIC_API_KEY` | From Anthropic, not Meta. Only for AI reply drafts |
| `AUTH_REQUIRED` / `JWT_SECRET` | Login. Off for local demo. `JWT_SECRET` must be 32+ characters when login is on |
| `CORS_ORIGINS` (optional) | Extra browser origins allowed to call the API; localhost always works. Required when `NODE_ENV=production` |

`.env` always wins over credentials saved from the CRM "Connect WhatsApp" screen. Never commit `.env`.

For coexistence, leave `META_ACCESS_TOKEN` empty and set `APP_ENCRYPTION_KEY`. The signup page stores the business token from Meta's code exchange. A token left in `.env` replaces that saved token after a restart.

**Credential check on 23 Oct 2026:** there is still no `.env` and no `data/whatsapp.db`. Every Meta value is missing. No Graph call was made, and no WhatsApp number was registered, migrated, or disconnected. Copy `.env.example` to `.env` and fill the values yourself. Do not put sample keys in that file.

## 3. Meta Developer setup

a. **Token:** business.facebook.com > Business settings > Users > System users > add a system user > assign
your app and WhatsApp account with full control > Generate token with `whatsapp_business_messaging` and
`whatsapp_business_management` (choose "never expires" if offered).
b. **App:** developers.facebook.com > your Business-type app > add the **WhatsApp** product. Menu names move
around; the IDs above are always on WhatsApp > API Setup.
c. **Sender number:** use Meta's test number, or a number that is **not** on the WhatsApp Business app. The CRM OTP screen calls Meta's register API only after you tick the Cloud API-only confirmation. It never calls deregister. If Meta returns `is_on_biz_app=true` and `platform_type` is not `CLOUD_API`, registration is refused even if the box is ticked, so the mobile app stays connected.

## 3b. WhatsApp Business app coexistence — not supported by this OTP screen

Coexistence means the **same** number stays logged in on the WhatsApp Business mobile app and can also send and receive through Cloud API. The separate page `aijewel-crm-demo/coexistence.html` launches Embedded Signup v4 with `featureType` `whatsapp_business_app_onboarding` and sends the authorization code to the server. The server exchanges that code and continues only when Meta reports `is_on_biz_app=true` and `platform_type=CLOUD_API`. It does not call add-phone, OTP, register, deregister, or migrate. Opening that page does not mean Meta has approved your app.

What is already in the webhook, and does not change your number: `messages` (customer messages and delivery statuses), `smb_message_echoes` (messages you send from the Business app), `history` (optional chat history), and `smb_app_state_sync` (contact names; a remove does not delete the CRM contact).

What you still have to build and qualify for, in Meta, before both can stay active:

1. Your Meta app must be a **Solution Partner or Tech Provider**. A normal Business app with a system-user token is not Embedded Signup.
2. Use **Embedded Signup v4** (v2 and v3 are deprecated on 15 October 2026). In the launch extras set `featureType` to `whatsapp_business_app_onboarding` and `sessionInfoVersion` to `3`.
3. The phone must be the **WhatsApp Business app version 2.24.17 or newer**, not the consumer WhatsApp app. The business confirms in the app, including whether to share chat history.
4. On the session event `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, exchange the code for a token the same way as a normal Embedded Signup customer, then **skip phone-number registration**. The number is already registered. Do not call `/register` or `/deregister`.
5. Subscribe the WABA, and in the dashboard also subscribe the webhook fields `history`, `smb_app_state_sync`, and `smb_message_echoes` (plus `messages`).
6. Within **24 hours** of Embedded Signup, call the SMB App Data API (`POST /<PHONE_NUMBER_ID>/smb_app_data`) for contacts (`smb_app_state_sync`) and history. The coexistence completion route does that after Meta reports `is_on_biz_app=true` and `platform_type=CLOUD_API`. The OTP screen does not. The webhook stores the results. A contact removal does not delete the CRM contact.
7. Confirm with a read-only Graph call: `GET /<PHONE_NUMBER_ID>?fields=is_on_biz_app,platform_type`. Coexistence is active only when `is_on_biz_app` is true **and** `platform_type` is `CLOUD_API`. `npm run check:meta` prints this and does not change the number.

Limits after a real coexistence onboard: about 20 messages per second, no group-chat sync, no Cloud API voice/video for that number, and companion devices are unlinked once (supported ones can be linked again; WhatsApp for Windows is not supported). Official guide: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/

## 4. Public HTTPS webhook

Meta only calls **public HTTPS** URLs.

- **Quick test (your PC):** `cloudflared tunnel --url http://localhost:4000` or `ngrok http 4000` — put the
  `https://…` address it prints in `PUBLIC_BASE_URL`, restart the backend.
- **Server:** run the backend on a VPS (`npm run build && npm start`, keep it alive with pm2/systemd, keep
  `data/` on persistent disk) behind Caddy or nginx with a real certificate, proxying to port 4000.

**Callback URL = `PUBLIC_BASE_URL` + `/api/webhook/whatsapp`** (the backend prints it at startup).

> **Security — important.** Login exists and is **off** until `AUTH_REQUIRED=true` (with `JWT_SECRET` of at least 32 characters). While login is off, anyone who can reach the API can read chats and send messages. `NODE_ENV=production` refuses to start unless login is on and `CORS_ORIGINS` is set. Expose **only** `/api/webhook/whatsapp` publicly (e.g. an nginx `location = /api/webhook/whatsapp` that proxies, and everything else denied), and use the CRM from your own machine/VPN. With a tunnel, the tunnel exposes everything, so use it for short tests only.

## 5. Connect Meta to the webhook, then test

1. Meta Dashboard > WhatsApp > **Configuration** > Webhook: Callback URL as above, Verify token =
   `META_WEBHOOK_VERIFY_TOKEN` > **Verify and save**. Backend log shows `[webhook] verified by Meta`.
2. Under Webhook fields, **subscribe to `messages`**. If you later complete coexistence Embedded Signup, also subscribe to `history`, `smb_app_state_sync`, and `smb_message_echoes`.
3. Subscribe your WABA to the app (the number+OTP screen tries this; otherwise run it once):
   `curl -X POST "https://graph.facebook.com/$META_GRAPH_API_VERSION/$META_WABA_ID/subscribed_apps" -H "Authorization: Bearer $META_ACCESS_TOKEN"`
4. `npm run check:meta` — all lines should PASS.
5. **Incoming:** from a real phone, WhatsApp your business number. It appears in the CRM within seconds
   (no refresh). With the Meta *test* number, first add your phone under API Setup > "To" recipients.
6. **Outgoing:** reply from the CRM. Status goes `SENDING → SENT`, then `DELIVERED → READ` as Meta confirms.
   WhatsApp only allows free-text replies **within 24 hours of the customer's last message**; otherwise the
   message is saved as FAILED with the reason.
7. **AI Reply:** needs `ANTHROPIC_API_KEY` in `.env`; it only fills the message box — you press Send.

## 6. Still required by Meta for real customers

Business verification; app switched to **Live** mode; a permanent token; an approved display name; a payment
method on the WhatsApp account; **approved message templates** to message customers first or after 24 hours.
The CRM pages still have no template composer. The backend route `POST /api/messages/template` sends a template Meta has already approved. Advanced access for permissions if Meta asks.

## 7. What was changed and tested

Backend (`whatsapp-integration/`): `.env.example`, `package.json`, `src/config.ts`, `src/index.ts`,
`src/connection/state.ts`, `src/db/db.ts`, `src/db/repo.ts`, `src/providers/MetaWhatsAppProvider.ts`,
`src/realtime/socket.ts`, `src/routes/connection.routes.ts`, `src/routes/conversations.routes.ts`,
`src/webhooks/whatsapp.webhook.ts`; **new:** `src/services/messageStatus.ts`, `src/utils/cors.ts`,
`src/utils/metaErrors.ts`, `scripts/meta-check.ts`, `test/webhook.test.ts`.
Frontend (`aijewel-crm-demo/`): `js/api.js`, `js/app.js` (show why a message FAILED).

Already present and kept: webhook GET verification, X-Hub-Signature-256 check, inbound/outbound/status
handling, Socket.IO updates, AI Reply drafting, demo-vs-real labelling.

Fixed or added: `.env` credentials no longer overridden by old ones saved in the database; `PUBLIC_BASE_URL`
and `CORS_ORIGINS`; status webhooks that arrive before the sent message is saved are parked and applied (before,
they were lost); a database unique index on the WhatsApp message id; the failure reason is stored and shown; plain-language
Meta errors (expired token, 24-hour window, test-number list…); 4096-character limit; a reply with no message id
is treated as failed; Socket.IO limited to allowed origins; startup checklist; secrets never logged.

**Offline test result (this workspace, Node v24.19.0):** `npm test` — unit tests 68 passed, 0 failed; webhook tests 79 passed, 0 failed. `npm run typecheck` passed.
**Not tested against Meta:** there is no `.env`, so `npm run check:meta` stops on missing variables and does not call Graph. Live delivery is not proven. Git is not installed on this PC, so a full `npm install` cannot fetch Baileys' GitHub dependency until Git is installed (the Meta tests do not need Baileys).

## 8. Known limits

- WhatsApp Business app coexistence is **not** turned on by environment variables or the OTP screen. See section 3b. `coexistence.html` exchanges the code and, only after Meta reports coexistence, starts contact and history sync. It does not register, deregister, migrate, or delete the number.
- Unofficial "Connect by QR" (Baileys) mode still exists in the project; it breaks WhatsApp's terms. Say the word and I'll remove it.
- Photos/voice/documents from customers show as `[image message]` placeholders.
- Opening a chat does not send read receipts back to WhatsApp.
- A token typed into "Connect WhatsApp" is stored encrypted only when `APP_ENCRYPTION_KEY` is set. Without that key it is kept in memory until restart. Prefer `.env`.
- Static "Local Demo · DEMO_MODE=true" sidebar/Settings text is unchanged (unrelated pages).
