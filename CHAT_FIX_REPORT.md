# WhatsApp chat fix report

Base: AIJewel-FullStack-WhatsApp-InputFix.zip (no staff login). Mode tested: DEMO/mock + signed Cloud-API-style webhooks.
NOT tested against the real Meta Cloud API or a real QR-linked phone.

## Fixed
- AI Reply drafts into the message box (never sends). Server-side: POST /api/ai/reply
- Send shows the message immediately (SENDING -> SENT / DEMO / FAILED)
- Incoming webhook: dedupe, RECEIVED status, WhatsApp timestamps, new-customer conversations, wrong phone_number_id ignored
- QR mode: replies from "@lid" chats were dropped; phone number is now resolved (unverified on a real phone)
- DELIVERED / READ only from the provider; never downgrade; failed sends stay visible as FAILED
- Per-message Socket.IO updates + polling fallback when the socket is down
- render() cleared the page before building the new one, losing typing focus/scroll on live updates
- All messages stored in SQLite and survive refresh

## Configuration needed
- AI Reply: ANTHROPIC_API_KEY (backend .env)
- Cloud API replies: META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN, META_PHONE_NUMBER_ID, META_ACCESS_TOKEN, public HTTPS webhook URL registered in Meta
- Webhook now rejects unsigned requests unless META_APP_SECRET is set (local testing only: ALLOW_UNSIGNED_WEBHOOKS=true)
- QR mode: scan the QR in Connect WhatsApp (webhooks not used)

Run: cd whatsapp-integration && npm install && cp .env.example .env && npm run dev  (Node 22.5+)
Frontend: serve aijewel-crm-demo on any localhost port (e.g. python -m http.server 8080).
