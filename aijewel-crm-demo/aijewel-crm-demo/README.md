# AIJewel CRM — Local Demo (Phase 0 / Preview Build)

This is a **working, click-through demo** of the AIJewel CRM concept from your
master spec — Dashboard, Leads, Customers, WhatsApp, Campaigns, Calendar,
Calls, Knowledge Base, Voice Bot, Reports, Notifications, Users, and Audit
Logs — running entirely as a static front-end with mock data, no install
required.

## ⚠️ What this is, and isn't

Your master prompt describes a **production system**: Next.js + NestJS +
PostgreSQL + Prisma + Docker + Redis + Playwright, 15 build phases, real
authentication, real database, real file storage for call recordings, and
a real backend for every module. That is a multi-week engineering build,
not something that can be generated correctly in a single pass — your own
document says as much in Section 56 ("build incrementally... do not attempt
to generate the entire application in one huge uncontrolled implementation")
and Section 63 (plan first, implement Phase 1 only, then stop and report).

**What's in this zip** is the fastest way to put something real in your
hands right now: a browser-based demo that mirrors the screens in your
reference image, with realistic mock data (124 seeded leads, WhatsApp
conversations, campaigns, calls, meetings, knowledge base articles, a voice
bot state-machine simulation, audit logs) and working interactions — add a
lead, detect duplicates, run a WhatsApp-group import simulation, send/receive
WhatsApp messages, generate an AI reply from the knowledge base, build a
campaign through a 5-step wizard with variable personalization preview, book
a meeting, and browse a lead's full 360° activity timeline.

There is **no backend, no database, and no Docker** here — everything runs
in the browser and persists to `localStorage` on your machine only. This is
intentionally scoped as a demo/prototype layer, matching your own
`DEMO_MODE=true` requirement (Section 47), not the real Phase 2+ backend.

## How to run it

You don't need Node, Docker, or any install. Two options:

**Option A — just open it**
1. Unzip this folder.
2. Double-click `index.html` (or open it in Chrome/Edge/Firefox).

**Option B — serve it locally (recommended, avoids any browser file:// quirks)**
```bash
cd aijewel-crm-demo
python3 -m http.server 8080
# then open http://localhost:8080 in your browser
```
or, if you have Node installed:
```bash
npx serve .
```

That's it — the app loads with seed data automatically on first run.

## What's new in this update

- **Call permission gating** — clicking the voice-call button on a
  conversation that hasn't granted permission now opens a "Request Call
  Permission" flow first, matching the real WhatsApp constraint: businesses
  cannot cold-call, a permission request must be sent in-chat and accepted
  before any call can be placed. The demo simulates the customer accepting
  after a short delay; in a real deployment this only resolves when Meta's
  webhook delivers the customer's actual response.
- **Voice call screen** in WhatsApp — click the ☎ button on any conversation.
  Runs a Calling → Ringing → Connected flow with a live duration timer, mute/
  speaker/keypad controls, and logs a real entry to Call History when it ends.
  This UI mirrors the real signaling sequence (call permission → connect)
  used by the actual `MetaWhatsAppProvider` calling code — see the separate
  `whatsapp-integration` backend for the real API calls.
- **Video call screen** — click 🎥. This is explicitly labeled as a
  WebRTC-style mockup, **not** a real WhatsApp video call, because native
  video calling isn't yet generally available on the WhatsApp Business
  Platform (confirmed against Meta's current docs). This follows the "don't
  fake it" instruction directly — the closest real alternative (sending a
  meeting link) is what the backend actually does.
- **Incoming call simulation** — "Simulate Incoming Call" on the Calls page
  shows an Accept/Decline banner; declining or letting it time out logs a
  Missed call automatically.
- **Call history** now shows direction (incoming/outgoing), type (Voice/
  Video/Bot), and recording + transcript indicators with a mock transcript
  viewer.
- **Customer info panel** in WhatsApp now shows lead source, campaign,
  interested product, status and assignment — matching the Meta Ads → 
  WhatsApp → CRM lead journey from your spec — plus quick "Add Note" and
  "Schedule Follow-up" actions.

## What you can actually do in the demo

- **Dashboard** — live KPIs computed from the seeded lead/campaign data
- **Leads** — search, filter by status, paginate (124 seeded leads),
  add a lead (with phone-based duplicate detection), simulate a
  500-contact WhatsApp group CSV import with an import summary
- **Lead 360 view** — click any lead for full details, calls, meetings,
  and an activity timeline; trigger a mock call, jump to WhatsApp, create
  a follow-up
- **WhatsApp** — multiple conversations, send a message (simulates
  SENT → DELIVERED → READ plus an auto-reply), or generate an AI reply
  grounded in the mock knowledge base
- **Campaigns** — table of campaigns + a 5-step creation wizard
  (Details → Audience → Content → Personalization Preview → Schedule)
  with `{{customer_name}}` / `{{shop_name}}` / `{{location}}` variable
  substitution
- **Calendar** — month view with meeting markers, upcoming meetings list,
  "create meeting" simulates the MockCalendarProvider
- **Calls** — call log with manual/automated split, mock playback button
- **Knowledge Base** — categorized articles that the WhatsApp "AI Reply"
  button draws from
- **Voice Bot** — runs the actual state machine from your spec
  (GREETING → IDENTIFY_CUSTOMER → ... → END_CALL) as an animated script
- **Reports, Notifications, Users, Audit Logs, Settings** — populated
  screens showing the shape of each module, including a "Reset Demo Data"
  control in Settings

## Roadmap: turning this into the real system

This demo is the honest starting point for your actual spec. The real
build follows your own Section 56 phase list. Suggested next step: I build
**Phase 1 (Project Foundation) and Phase 2 (Database + Auth)** for real —
a working `apps/web` (Next.js) + `apps/api` (NestJS) + `docker-compose.yml`
+ Prisma schema + migrations you can run with `docker compose up` on your
laptop — and stop there for your review, exactly as your spec requires,
before continuing to Leads, WhatsApp mocks, Campaigns, etc.

| Phase | Scope | Status |
|---|---|---|
| 0 | Clickable demo (this zip) | ✅ done |
| 1 | Project foundation (monorepo, Docker, CI skeleton) | not started |
| 2 | PostgreSQL + Prisma schema/migrations + auth (JWT, roles) | not started |
| 3 | Lead management (real CRUD, CSV import, pagination/indexing) | not started |
| 4 | WhatsApp mock provider (real interface + swappable adapter) | not started |
| 5 | Campaign management | not started |
| 6–15 | Knowledge base/AI, personalization, calls, calendar, voice bot, dashboard, audit/security, testing, performance, final local acceptance | not started |

If you'd like, tell me to start Phase 1 and I'll scaffold the real
monorepo (folder structure, Dockerfiles, Prisma schema for the ~28 entities
in Section 5, and the `docker compose up` setup) as its own deliverable.

## File structure

```
aijewel-crm-demo/
  index.html         — app shell
  css/style.css       — design system (dark navy + gold, per screenshot)
  js/data.js          — mock data + localStorage-backed Store
  js/app.js           — router + view renderers + interactions
  README.md           — this file
```
