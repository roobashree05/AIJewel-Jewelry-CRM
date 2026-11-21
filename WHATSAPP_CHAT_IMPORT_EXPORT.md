# WhatsApp chat — Import / Export + Chat & Reply

WhatsApp page now has two extra buttons next to the existing ones:

- **⇩ Import Chat** — load a chat exported from the WhatsApp phone app into the CRM.
- **⇧ Export Chat** — download the open conversation (WhatsApp `.txt`, or `.csv` for Excel).

Nothing else on the page (layout, colours, text, buttons) was changed.

## Process

1. **Phone → export.** WhatsApp → open the customer's chat → ⋮ / contact name → *Export chat* → **Without media**. Save/send the `.txt` (or `.zip`) file to your computer.
2. **CRM → import.** WhatsApp page → **Import Chat** → pick the file.
   - The CRM lists the names found in the chat. Choose which one is **you (the business)**.
   - Enter the customer's WhatsApp number (the export file does not contain it, unless the contact was unsaved).
   - **Import & Open Chat.** A conversation is created (and a Lead with source WHATSAPP, same as *Add Customer*).
3. **Chat & reply.** The imported conversation behaves like any other: type in the box and *Send* — it goes out through whichever WhatsApp connection is active (QR link or Meta Cloud API). Incoming replies appear live as before.
4. **Export back out** any time: **Export Chat** → `.txt` (WhatsApp layout — can be imported again) or `.csv`.

## What is kept exactly
Message text, order, who said it, date and time (shown in your own time zone). Multi-line messages stay multi-line. Characters like `<` `>` are shown as typed (e.g. `<Media omitted>`).

## Good to know
- **Re-importing the same file is safe** — already imported messages are skipped, not duplicated. Import a newer export of the same chat to add only the new messages.
- Photos/voice notes are not imported (use *Without media*); WhatsApp's own placeholder text such as `<Media omitted>` is kept.
- One-to-one chats only. Group chats are refused with a clear message.
- Exports only have minute precision (no seconds); messages in the same minute keep their original order.
- Date format (DD/MM vs MM/DD) is detected from the file itself.
- Importing/exporting works with `WHATSAPP_PROVIDER=mock` too; *sending* a reply to a real phone needs the QR link or Meta credentials, as before.
- A small fix came with this: message times from the database are now shown in your local time zone (before they were shown as UTC).

## Files
Backend: `src/utils/waChat.ts` (new), `src/routes/conversations.routes.ts`, `src/db/repo.ts`, `src/index.ts` (JSON limit raised to 50 MB for big exports).
Frontend: `js/api.js`, `js/app.js` (import/export dialogs; message text is now HTML-escaped so imported text can't break the page).

## Tested / not tested
Tested here: parser (Android + iPhone layouts, 12h/24h, DD/MM + MM/DD, multi-line, Tamil text, `.zip`), export→import round trip, duplicate-safe import into SQLite, and the browser flow (file → names → import → chat → send) against a stand-in server.
Not tested here (no internet for `npm install`): the Express routes on the real server, and real WhatsApp delivery. If anything errors, send me the exact message.

---

# WhatsApp-style chat update (list · search · Add Customer · No messages yet)

Only the WhatsApp page was changed.

- **Left list + search** — filters by name, number or last message ("No chats found" when nothing matches). New chats appear at the **top**.
- **Add Customer** — form: Name, (Shop optional), Country, Country Code (auto-fills from Country, editable), Phone Number. Saves to the existing contacts/conversations/leads tables, shows the customer in the list and opens the chat at once. Same number again just opens the existing chat.
- **Chat area** — customer name + number, messages with time and status, Send (or Enter). Messages are saved in SQLite and stay after refresh/restart; each customer's chat is separate.
- **Empty chat** — shows "No messages yet" (list preview too) instead of a blank page.
- **Demo mode honesty** — in mock mode sent messages are stored and shown as **"Demo — not sent to WhatsApp"**. With QR / Meta connected they show the real SENT / DELIVERED / READ.
- Call, Video Call, AI Reply, Import/Export Chat, Open Lead etc. unchanged.
- Small fix: opening a chat now marks the clicked chat (not the previous one) as read.

Changed files: backend `routes/contacts.routes.ts`, `routes/conversations.routes.ts`, `db/repo.ts`; frontend `js/api.js`, `js/app.js`.
Tested: the real route files + SQLite behind a stand-in web server (add customer, empty chat, send, restart server → messages still there, separate chats, duplicate number, bad number) and the full browser flow. Not tested here: real `npm install` startup and real WhatsApp delivery.

---

# Fix: message box / Send button missing in long chats

**Cause:** in `css/style.css` the chat panel (a CSS grid cell) grew to fit all messages instead of scrolling, so the panel's `overflow:hidden` cut off the input row.
**Fix (CSS only):** `.wa-layout` row is now `minmax(0,1fr)`, `.wa-col` and `.wa-msgs` get `min-height:0`, the input row cannot shrink. History scrolls on its own; the input + Send stay pinned at the bottom of the chat panel.

**Sending states** (`js/app.js`): button shows *Sending…* and is disabled while the request runs; success and error toasts; on error the typed text stays in the box (the failed attempt is saved in the chat as FAILED). Typed text, focus and scroll position survive live updates; Enter sends, Shift+Enter does nothing special.

**Honest statuses**
- SENT / DELIVERED / READ come **only** from the WhatsApp provider (QR acks or Meta webhooks). The page now also refreshes on the backend's `message:status` event so a confirmation shows up without reloading.
- Demo/mock mode saves the message but labels it **"Demo — not sent to WhatsApp"**. The old offline-demo fake DELIVERED/READ animation and the fake customer auto-reply were removed.
- **AI Reply** on a live backend now asks for confirmation first (it sends canned text from the local demo bank to a real customer; no AI backend exists yet).

**Still required for real WhatsApp delivery**
1. Backend running (`npm install`, `npm run dev`) with `WHATSAPP_PROVIDER=qr` and a scanned QR (Connect WhatsApp), or `WHATSAPP_PROVIDER=meta` with `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN` and the webhook URL (public HTTPS, e.g. ngrok) registered in Meta.
2. Meta Cloud API only allows free-text replies within 24 h of the customer's last message; otherwise use an approved template.
3. The sidebar footer text "DEMO_MODE=true · All providers mocked" is static text in `index.html` (left unchanged as requested). Trust the line under the WhatsApp title ("linked by QR" / "mock provider") and the message status labels instead.
