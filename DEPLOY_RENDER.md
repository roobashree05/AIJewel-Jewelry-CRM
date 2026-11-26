# Deploy AIJewel CRM on Render (replace ngrok)

This guide deploys the **existing** CRM + WhatsApp backend as **one** permanent HTTPS service.  
No CRM UI redesign. Secrets stay in the Render dashboard (never in git).

I cannot finish the deploy from this machine without your Render + GitHub login. Follow the steps below.

---

## Why one service (not two)

Today `serve-https.js` proxies `/api`, `/health`, and `/socket.io` so the browser uses **one origin**.  
Production mirrors that: Express serves the existing static CRM **and** the API on the same URL.

- Socket.IO works without CORS gymnastics  
- `js/config.js` already uses `location.origin`  
- Meta webhook = `https://YOUR-APP.onrender.com/api/webhook/whatsapp`

---

## SQLite data safety (read this first)

| Risk | Mitigation |
|------|------------|
| Render’s default disk is **ephemeral** — redeploys wipe `./data` | Blueprint mounts a **persistent disk** at `/var/data` with `DATABASE_FILE=/var/data/whatsapp.db` |
| Free web services **sleep** — Meta webhooks fail while asleep | Use **Starter** (or higher), not Free |
| Local DB is not uploaded automatically | Run `scripts/backup-sqlite.ps1` before deploy. First cloud boot creates a **new** empty DB unless you restore a backup onto the disk |

**PostgreSQL:** not required for this app size. Stay on SQLite + disk for now. A Postgres migration is a separate, planned project (export → schema → import → verify). Do **not** wipe the local DB.

---

## 0. Backup local database

In PowerShell from the repo root:

```powershell
.\scripts\backup-sqlite.ps1
```

Keep the file under `backups\` offline. Do not commit `.db` files (already gitignored).

---

## 1. Push the project to GitHub

Repo remote (already configured): `https://github.com/roobashree05/AIJewel-Updated.git`

1. Sign in to GitHub as the account that owns that repo (`roobashree05` or a collaborator).  
2. Commit and push `main` (includes `render.yaml`, static CRM serving, auth UI, etc.).  
3. Confirm `.env` is **not** in the push (gitignored).

If `git push` fails with permission denied for another user, log out of that Git credential and log in as the repo owner.

---

## 2. Create the Render service

### Option A — Blueprint (recommended)

1. Open [https://dashboard.render.com](https://dashboard.render.com) and sign in.  
2. **New** → **Blueprint**.  
3. Connect the GitHub repo `roobashree05/AIJewel-Updated`.  
4. Select branch `main` and apply `render.yaml`.  
5. Render creates web service `aijewel-crm` + disk `aijewel-sqlite`.

### Option B — Manual Web Service

1. **New** → **Web Service** → connect the same repo.  
2. Settings:

| Field | Value |
|-------|--------|
| Root Directory | `aijewel-whatsapp-integration/whatsapp-integration` |
| Runtime | Node |
| Build Command | `npm ci && npm run build && mkdir -p public-crm && cp -R ../../aijewel-crm-demo/aijewel-crm-demo/. public-crm/` |
| Start Command | `node dist/index.js` |
| Instance | **Starter** (always on) |
| Health Check Path | `/health` |

3. **Disks** → add disk, mount path `/var/data`, size 1 GB.

---

## 3. Environment variables (Render Dashboard → Environment)

Set these **after** you know the public URL (e.g. `https://aijewel-crm.onrender.com`).  
Copy **values from your local `.env`** into Render — do not paste them into chat or git.

### Required

| Key | Example / notes |
|-----|-----------------|
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `true` |
| `LISTEN_HOST` | `0.0.0.0` |
| `PORT` | `4000` (Render also injects `PORT`; either works if the app reads it — already does) |
| `DATABASE_FILE` | `/var/data/whatsapp.db` |
| `CRM_STATIC_DIR` | `./public-crm` |
| `AUTH_REQUIRED` | `true` |
| `JWT_SECRET` | 32+ random characters (new secret is fine in cloud) |
| `ADMIN_EMAIL` | your admin email |
| `ADMIN_PASSWORD` | 10+ chars, letters + numbers (remove after first boot if you want) |
| `PUBLIC_BASE_URL` | `https://YOUR-SERVICE.onrender.com` (no trailing slash) |
| `CORS_ORIGINS` | same as `PUBLIC_BASE_URL` |
| `WHATSAPP_PROVIDER` | `meta` |
| `META_WABA_ID` | from local `.env` |
| `META_PHONE_NUMBER_ID` | from local `.env` |
| `META_ACCESS_TOKEN` | from local `.env` |
| `META_APP_SECRET` | from local `.env` |
| `META_APP_ID` | from local `.env` |
| `META_EMBEDDED_SIGNUP_CONFIG_ID` | from local `.env` |
| `META_WEBHOOK_VERIFY_TOKEN` | same string you will keep in Meta |
| `META_GRAPH_API_VERSION` | `v26.0` |
| `APP_ENCRYPTION_KEY` | 32+ random hex/chars |
| `AI_AUTO_REPLY` | `false` (recommended for review/safety) |

### Optional (Meta App Review demo user)

| Key | Notes |
|-----|--------|
| `SEED_META_REVIEWER` | `true` once |
| `META_REVIEWER_EMAIL` | demo email |
| `META_REVIEWER_PASSWORD` | 10+ chars, letters + numbers |
| `META_BUSINESS_PORTFOLIO_ID` / `NAME` | if you use coexistence |

Redeploy after saving env vars.

---

## 4. Point Meta at the permanent URL

In **Meta App Dashboard → WhatsApp → Configuration**:

1. Callback URL: `https://YOUR-SERVICE.onrender.com/api/webhook/whatsapp`  
2. Verify token: exactly `META_WEBHOOK_VERIFY_TOKEN`  
3. Subscribe to the same webhook fields you use today (messages, etc.)

In **App settings → Basic / Facebook Login**:

- App Domains: `YOUR-SERVICE.onrender.com`  
- Valid OAuth Redirect URI (if using Embedded Signup): `https://YOUR-SERVICE.onrender.com/`  
- JavaScript SDK allowed domain: `YOUR-SERVICE.onrender.com`

Remove or stop relying on `fragile-nutshell-tiny.ngrok-free.dev`.

---

## 5. Verify (external browser)

1. Open `https://YOUR-SERVICE.onrender.com/` — Sign in screen (no ngrok warning).  
2. Log in with admin (or reviewer) credentials.  
3. Dashboard loads.  
4. `https://YOUR-SERVICE.onrender.com/health` → `"ok":true`, `"authRequired":true`.  
5. WhatsApp page shows Cloud status from the live API.  
6. Send a test inbound WhatsApp message → appears without refresh (Socket.IO).  
7. Restart the Render service → URL unchanged; DB still on `/var/data` if the disk is attached.

---

## 6. Optional: restore local SQLite onto Render

Only if you need local conversation history in the cloud:

1. Deploy once so `/var/data` exists.  
2. Render Shell (paid) or a one-off upload method you trust.  
3. Stop the service, replace `/var/data/whatsapp.db` with your backup, start again.  
4. Confirm `/health` and login still work.

If you skip restore, cloud starts with a **fresh** DB; Meta messaging still works; admin/reviewer users are recreated from env on first empty `users` table.

---

## What was added in the repo (deployment-only)

| File | Purpose |
|------|---------|
| `render.yaml` | Render Blueprint (web + disk + build/start) |
| `DEPLOY_RENDER.md` | This guide |
| `scripts/backup-sqlite.ps1` | Local DB backup |
| Backend `CRM_STATIC_DIR` + static serve | Same-origin CRM without changing UI files |
| `.env.example` | Documents production keys (no secrets) |

CRM HTML/CSS/pages/content were **not** redesigned for hosting.

---

## After deploy — stop ngrok

1. Stop local `ngrok`, `serve-https.js`, and (optionally) local backend.  
2. Share only the Render URL with your manager / Meta.  
3. Keep local `.env` for development; production secrets live only in Render.
