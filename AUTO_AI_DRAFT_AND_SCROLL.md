# Auto AI draft + chat scroll (this update)

Only two files changed: `aijewel-crm-demo/aijewel-crm-demo/js/app.js` and `css/style.css`. Nothing else was touched.

## Auto AI draft
- When a customer's latest message has no reply yet, the CRM prepares an AI reply and puts it in the message box (WhatsApp page, backend connected).
- It is only a DRAFT: nothing is sent until you press Send. You can edit it first.
- It never overwrites text you are typing, never runs for messages older than 24 hours, and runs once per customer message.
- A small "Auto draft" checkbox next to the AI Reply button turns this on/off (remembered in your browser). The AI Reply button works as before.
- Needs `ANTHROPIC_API_KEY` in the backend `.env`; if it is not set, auto draft stays quiet and AI Reply shows its usual "not configured" message.

## Chat scroll
The message area already scrolled (kept as is). Added: the right-hand Customer Info panel now scrolls when its content is taller than the screen, and scrolling inside the chat no longer scrolls the whole page behind it.
