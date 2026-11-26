# AIJewel CRM: Windows PowerShell setup and run guide

Everything below is for **Windows PowerShell**. Replace `C:\path\to` with where you unzipped the project.
Two folders are involved:

| What | Folder |
|---|---|
| Backend (API, WhatsApp, database) | `AIJewel-Project\aijewel-whatsapp-integration\whatsapp-integration` |
| Frontend (the CRM website) | `AIJewel-Project\aijewel-crm-demo\aijewel-crm-demo` |

## 0. Prerequisites (one time)

```powershell
node -v        # must print v22.5.0 or higher. If not, install the LTS from https://nodejs.org
npm -v
py --version   # Python 3 is only used to serve the frontend; or use "npx serve" instead (step 2)
```

## 1. Backend: install and start in DEMO mode (safe, sends nothing to WhatsApp)

```powershell
cd "C:\path\to\AIJewel-Project\aijewel-whatsapp-integration\whatsapp-integration"
npm install
Copy-Item .env.example .env        # .env.example already defaults to WHATSAPP_PROVIDER=mock
npm test                           # runs the offline tests; expect "61 passed" and "70 passed"
npm run db:migrate                 # creates/updates tables. Never deletes data; backs up first if data exists
npm run dev                        # leave this window open
```

Check it (new PowerShell window):

```powershell
Invoke-RestMethod http://localhost:4000/health
# expect: ok = True, provider = mock, integration = demo
```

## 2. Frontend: run the CRM

```powershell
cd "C:\path\to\AIJewel-Project\aijewel-crm-demo\aijewel-crm-demo"
py -m http.server 8080             # or:  npx serve . -l 8080
```

Open <http://localhost:8080>. The CRM finds the backend through `js/config.js` (`http://localhost:4000`).
Optional frontend test: `node tests\api.test.js` (expect "15 passed").

## 3. Generate random secrets (PowerShell 5.1 and 7)

```powershell
function New-Secret([int]$bytes = 32) {
  $b = New-Object byte[] $bytes
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  -join ($b | ForEach-Object { $_.ToString('x2') })
}
New-Secret 32 | Set-Clipboard      # copied to the clipboard; paste it into .env (never into chat or email)
```

Use a different value for each of: `JWT_SECRET` (use `New-Secret 48`), `APP_ENCRYPTION_KEY`, `META_WEBHOOK_VERIFY_TOKEN`.

## 4. Turn on login (recommended before any real use)

Edit `.env` (`notepad .env`):

```
AUTH_REQUIRED=true
JWT_SECRET=<paste a 48-byte secret>
ADMIN_EMAIL=you@yourcompany.com
ADMIN_PASSWORD=<10+ characters, letters and numbers>
```

Restart `npm run dev` (the first administrator is created once; then **delete `ADMIN_PASSWORD` from `.env`**).

Open the CRM and use the **Sign in** screen with that email and password. When `AUTH_REQUIRED=true`, CRM pages stay hidden until login succeeds. See `META_APP_REVIEW.md` for reviewer demo users and the recording checklist.

Optional CLI token (automation only):

```powershell
npm run auth:token -- you@yourcompany.com     # prints a token (valid JWT_EXPIRES_MINUTES, default 8 hours)
```

You can paste it into `aijewel-crm-demo\js\config.js` as `window.AIJEWEL_API_TOKEN` for scripts; prefer the Sign-in screen for Meta App Review.

## 5. REAL WhatsApp through Meta (needs your own Meta setup, see section 6)

1. Test with **your own number only**. In `.env` set `SEND_ALLOWLIST=<your number with country code, digits only>`.
2. Public HTTPS address for Meta's webhook (development): install ngrok, then
   ```powershell
   ngrok http 4000          # copy the https://xxxx.ngrok-free.app address
   ```
3. Fill `.env` (values come from the Meta dashboard; never share them):
   ```
   WHATSAPP_PROVIDER=meta
   META_WABA_ID=...
   META_PHONE_NUMBER_ID=...
   META_ACCESS_TOKEN=...
   META_APP_SECRET=...
   META_WEBHOOK_VERIFY_TOKEN=<your own random string>
   PUBLIC_BASE_URL=https://xxxx.ngrok-free.app
   META_GRAPH_API_VERSION=v26.0
   ```
4. Restart `npm run dev`. The start-up log lists any setting that is wrong (names only, never values).
5. Check the settings, then check them against Meta (no messages are sent by either command):
   ```powershell
   npm run check:meta
   Invoke-RestMethod http://localhost:4000/api/connection/cloud/config-check
   ```
   With login on, add `-Headers @{ Authorization = "Bearer <token>" }` to the `Invoke-RestMethod` call.
6. In Meta (section 6) enter Callback URL `https://xxxx.ngrok-free.app/api/webhook/whatsapp` and your verify token.
7. Send a WhatsApp message **from your phone to the business number**. It should appear in the CRM.
   Reply from the CRM; the tick status (sent, delivered, read) updates live.

Free-form replies only work within 24 hours of the customer's last message. After that use an approved template:

```powershell
$body = @{ conversationId = "<id>"; templateName = "your_approved_template"; languageCode = "en_US"; params = @("Ramesh","A-1042") } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/messages/template -ContentType "application/json" -Body $body
```

To return to demo mode at any time: `WHATSAPP_PROVIDER=mock` in `.env` (or "Demo" in the CRM Connect WhatsApp screen) and restart.

## 6. What only you can set up outside this project

| Item | Where / what |
|---|---|
| Meta developer app + WhatsApp product | developers.facebook.com > Create app > add WhatsApp |
| WABA ID and Phone Number ID | App dashboard > WhatsApp > API Setup (use the **Phone Number ID**, not the phone number) |
| Permanent access token | Meta Business Settings > System users > create > assign the app and WhatsApp account > generate token with `whatsapp_business_messaging` and `whatsapp_business_management`. The 24-hour test token expires. |
| App secret | App dashboard > App settings > Basic |
| Webhook | WhatsApp > Configuration: Callback URL = `PUBLIC_BASE_URL/api/webhook/whatsapp`, Verify token = your `META_WEBHOOK_VERIFY_TOKEN`, then **subscribe to the `messages` field**. For Business-app coexistence (only after Embedded Signup) also subscribe to `history`, `smb_app_state_sync`, and `smb_message_echoes` |
| Test recipients | While in development mode, Meta only delivers to numbers added under API Setup |
| Going live | Business verification, an approved display name, and approved message templates |
| Voice calling | Separate Meta Calling API approval plus a WebRTC client (not included); keep `CALLING_ENABLED=false` until then |
| Always-on server | A host with a public HTTPS address (a tunnel is for development only). Set `NODE_ENV=production`, `AUTH_REQUIRED=true`, `CORS_ORIGINS=https://your-crm-site` |

Meta references: <https://developers.facebook.com/docs/whatsapp/cloud-api/get-started/>,
<https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks/>,
<https://developers.facebook.com/docs/graph-api/changelog/version26.0>.

## 7. PostgreSQL and Redis

Neither is set up, and neither is required for the current design. The project stores data in SQLite (`data\whatsapp.db`),
which is verified by the tests. Details and when to change that are in `AUDIT_AND_CHANGES.md`.

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| `npm install` fails or `node:sqlite` not found | `node -v` must be 22.5 or newer |
| CRM shows demo data and a "requires sign-in" notice | Login is on: set `AIJEWEL_API_TOKEN` in `js\config.js` (section 4) |
| Browser console: CORS error | Add the CRM address to `CORS_ORIGINS` and restart (development allows localhost automatically) |
| Cannot start: "NODE_ENV=production requires..." | Intended safety check; set `AUTH_REQUIRED=true` and `CORS_ORIGINS` |
| Meta says "callback URL or verify token couldn't be validated" | `PUBLIC_BASE_URL` must be the live https address; the verify token must match exactly; backend must be running |
| Messages sent from the CRM show FAILED | The reason is shown and saved. Common: 24-hour window (use a template), expired token, number not in the test recipient list |
| Customer replies never appear | Webhook not verified, or the `messages` field is not subscribed, or `META_APP_SECRET` is wrong (check the backend log for "signature verification failed") |
| 403 "Blocked by SEND_ALLOWLIST" | The number is not on your test list; edit `SEND_ALLOWLIST` or clear it to go live |
