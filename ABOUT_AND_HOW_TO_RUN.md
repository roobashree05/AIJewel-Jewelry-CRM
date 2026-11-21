# AIJewel CRM — About This Package & How To Run It

**Note:** This file is new. Nothing inside `aijewel-crm-demo.zip` or
`aijewel-whatsapp-integration.zip` has been changed, redesigned, or
touched in any way — no colors, layout, fonts, pages, buttons, or code
were modified. This file only adds explanation and run instructions on
top of what you already have.

---

## 1. What's in this package

This package has **two separate zip files** — a frontend and a backend.
They work together, but each can also run on its own.

| Zip file | What it is | Runs on |
|---|---|---|
| `aijewel-crm-demo.zip` | The **frontend** — the actual AIJewel CRM website (Dashboard, Leads, Customers, WhatsApp, Campaigns, Calendar, Calls, Knowledge Base, Voice Bot, Reports, Notifications, Users, Audit Log). Pure HTML/CSS/JS, no install needed. | `http://localhost:8080` |
| `aijewel-whatsapp-integration.zip` | The **backend** — a real Node.js/TypeScript service that stores contacts, conversations, messages, and calls in a local SQLite database, and can connect to WhatsApp's real Meta API. | `http://localhost:4000` |

**On its own**, the frontend works as a **click-through demo** with mock
data saved in your browser (no backend required).

**Connected to the backend**, the same frontend can show and send real
leads, WhatsApp conversations, and calls stored in the database instead
of mock data.

You do not need the backend to just look at and click through the
website — only the frontend zip is required for that.

---

## 2. Quick start — just view the website (easiest)

1. Unzip `aijewel-crm-demo.zip` anywhere on your computer.
2. Open the extracted `aijewel-crm-demo` folder.
3. Double-click `index.html`.
4. It opens in your browser (Chrome/Edge/Firefox) and works immediately —
   no install, no internet connection, no server needed.

That's it. All data (leads, chats, campaigns, etc.) is mock/sample data
and is saved in your browser's local storage as you use it.

---

## 3. Recommended way — run the frontend as a local server

Opening `index.html` directly works, but some browsers restrict certain
features when a page is opened as a plain file. Running it through a
tiny local server avoids that.

**Step 1.** Unzip `aijewel-crm-demo.zip`.

**Step 2.** Open a terminal / Command Prompt / PowerShell inside the
extracted `aijewel-crm-demo` folder.

**Step 3.** Run one of these (pick whichever you have installed):

```bash
# If you have Python installed:
python3 -m http.server 8080
```

```bash
# If you have Node.js installed instead:
npx serve .
```

**Step 4.** Open your browser and go to:

```
http://localhost:8080
```

The website loads with sample data automatically.

---

## 4. Running the backend (real WhatsApp/database service) — optional

Only do this if you want real data (real leads/messages/calls saved to
a database) instead of the mock demo data.

**Requirement:** Node.js version **22.5 or newer**. Check with:
```bash
node -v
```
If it's older, download the latest from https://nodejs.org first.

**Step 1.** Unzip `aijewel-whatsapp-integration.zip`.

**Step 2.** Open a terminal inside the extracted `whatsapp-integration`
folder.

**Step 3.** Install dependencies:
```bash
npm install
```

**Step 4.** Create your environment file:
```bash
# Windows PowerShell:
Copy-Item .env.example .env
notepad .env

# Mac/Linux:
cp .env.example .env
nano .env
```
Fill in your own WhatsApp/Meta values if you have them. If you don't
have Meta credentials yet, leave `WHATSAPP_PROVIDER=mock` — the backend
still runs fully, just without sending real WhatsApp messages.

**Step 5.** Start the backend:
```bash
npm run dev
```

**Step 6.** Confirm it's running by opening:
```
http://localhost:4000/health
```
You should see `{"ok":true}`.

**Step 7 (only if you need real incoming WhatsApp messages).** In a
second terminal window, expose your local backend to the internet so
Meta can reach it:
```bash
ngrok http 4000
```
Copy the `https://xxxx.ngrok-free.app` link it gives you and paste it
into your Meta App Dashboard's webhook settings, as described in the
backend's own `README.md`.

---

## 5. Running both together (now connected)

1. Start the backend first (Section 4 above) — leave that terminal
   window open and running.
2. In a **separate** terminal window, start the frontend (Section 3
   above) — leave that running too.
3. Open `http://localhost:8080` in your browser.

The frontend now automatically detects whether the backend is running:
- **Backend running:** the WhatsApp and Calls pages say "Connected —
  live backend" at the top, and use real data from the backend's SQLite
  database instead of mock data.
- **Backend not running:** everything silently falls back to the
  original mock/demo experience — nothing breaks, no errors shown.

See `CONNECTION_REPORT.md` in this folder for the full list of exactly
what was connected, what still requires Meta configuration, and what
remains mock (because no backend exists yet for it).

---

## 6. If something doesn't work

| Problem | Likely cause | Fix |
|---|---|---|
| Blank page when opening `index.html` | Browser blocking local file access | Use the local-server method in Section 3 instead |
| `python3: command not found` | Python not installed | Install Python, or use the `npx serve .` option instead |
| `npm install` fails on Windows with a C++/Visual Studio error | Old version of this backend needing a native build tool | Make sure you're using the version in this zip — it uses Node's built-in SQLite and needs no build tools, just Node 22.5+ |
| Backend won't start / port already in use | Something else is using port 4000 | Close the other program, or change `PORT` in `.env` |
| WhatsApp messages don't send for real | No real Meta credentials configured | Expected until you add your real `META_ACCESS_TOKEN` etc. in `.env` — see the backend's own README |

---

## 7. Where to look for more detail

Each project also has its own, more detailed `README.md` inside its zip
— those are the original files and were **not changed**:

- `aijewel-crm-demo.zip` → `aijewel-crm-demo/README.md`
- `aijewel-whatsapp-integration.zip` → `whatsapp-integration/README.md`

This file is just a simpler, combined overview and step-by-step guide
sitting alongside them.
