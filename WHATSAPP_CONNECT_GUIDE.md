# Connect WhatsApp from the CRM (QR scan or Phone number + OTP)

WhatsApp page → **⚙ Connect WhatsApp**. Two methods, pick one.

## Which one should I use?

| | 📷 Scan QR | 📱 Phone number + OTP |
|---|---|---|
| How | Scan with phone: Settings → Linked devices | Meta sends an OTP (SMS / voice call) to the number |
| Official? | ❌ Unofficial (same as WhatsApp Web) | ✅ Official Meta Cloud API |
| Chat / send / receive | ✅ | ✅ |
| Add customer + number check | ✅ (checks the number is on WhatsApp) | ✅ |
| Voice call from CRM | ❌ Not possible | ✅ After Meta approves Calling API (not in USA/Canada/Egypt/Vietnam/Nigeria) |
| Video call from CRM | ❌ | ❌ Not generally available → CRM sends a meeting link |
| Account ban risk | ⚠ Yes, for bulk/automated messaging | Low (official) |
| Needs | Just a phone with WhatsApp | Meta Business account, WABA ID, access token. OTP registration is Cloud API only and disconnects the mobile app. It is refused while Meta says the number is still on the WhatsApp Business app. |

Incoming calls in QR mode are only logged in the Calls page (they keep ringing on your phone).

## Setup (one time)

```bash
cd whatsapp-integration
npm install        # now also installs baileys, qrcode, pino
cp .env.example .env
npm run dev
```
Then run the frontend as before and open http://localhost:8080 → WhatsApp.

## Method 1 — Scan QR
1. Connect WhatsApp → **Scan QR** → **Generate QR**.
2. Phone: WhatsApp → Settings → Linked devices → Link a device → scan.
3. Panel shows "Linked as +91…". Session is saved in `data/wa-session`, so a restart reconnects automatically.

## Method 2 — Phone number + OTP
1. In Meta Business Manager get your **WABA ID** and a permanent **System User access token** (permissions: `whatsapp_business_management`, `whatsapp_business_messaging`). Paste them once → *Save credentials* (checked against Meta).
2. This path **registers the number for Cloud API only**. It logs the number out of the WhatsApp mobile app. Tick the confirmation only when you do not need that number on the WhatsApp Business app. If Meta reports `is_on_biz_app=true` and the number is not already `platform_type=CLOUD_API`, the server refuses even if the box is ticked, and does not register, deregister, migrate, or delete it.
3. Enter country code, number, business display name → **Send OTP** (SMS or voice call).
4. Enter the OTP and choose any 6-digit PIN → **Verify & Connect**.
5. For *incoming* messages Meta must reach your server: `ngrok http 4000` and set the webhook to `https://<ngrok>/api/webhook/whatsapp` (see `WHATSAPP_META_SETUP.md`). If this number must stay on the WhatsApp Business app, leave the checkbox off and use **Connect existing WhatsApp Business app** on this same screen. That button launches Embedded Signup coexistence and does not send an OTP or call register. Send OTP is refused until the checkbox is on, and it is still refused if Meta says the number is on the Business app.

## Add customer
**+ Add Customer** → name, shop, country, number. Creates the WhatsApp chat **and** a Lead (source WHATSAPP). In QR mode a number that isn't on WhatsApp is rejected.

## Not yet verified
This was written without network access, so `npm install` and a live run could not be done here. TypeScript/JS syntax is checked; the real WhatsApp/Meta calls are untested. If something fails, send me the exact error text.
Credentials entered in the screen are stored in plain text in the local SQLite file — fine for local use; for production use `.env` / a secrets store.
