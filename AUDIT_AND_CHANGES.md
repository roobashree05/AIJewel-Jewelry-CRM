# AIJewel CRM + WhatsApp: audit and change report

Date: 12 Oct 2026. Scope: the frontend `aijewel-crm-demo` and backend `whatsapp-integration`.
Method: read all source, ran the project's own offline test first (baseline 48/48 passing), changed code incrementally, re-ran tests.
**Nothing here was tested against real Meta, a real phone, PostgreSQL or Redis.** See "What was NOT verified".

## 1. Audit result

### Works (verified by automated tests unless marked)
| Area | Result |
|---|---|
| Webhook GET handshake, POST signature check (HMAC-SHA256 on the raw body), duplicate protection, other-number filter | Passes. Matches Meta's documented webhook behavior |
| Inbound message storage with Meta's own timestamp, real-time push | Passes |
| Outbound text via Graph API, SENT / DELIVERED / READ / FAILED tracking, out-of-order and early status handling | Passes |
| Meta error translation (token expired, 24-hour window, test-recipient list...) saved with the failed message | Passes |
| Demo vs real separation (demo stores status `DEMO`, makes no Graph call) | Passes |
| Message persistence in SQLite; secrets absent from logs | Passes |
| Leads, calendar, knowledge base, dashboard, audit, chat import/export routes | **Read, not executed**: the server could not be started here (no Express installed, no network) |

### Missing or broken, now fixed
| # | Finding | Fix |
|---|---|---|
| 1 | No authentication or roles on any API route; audit "actor" came from a forgeable header | JWT login (HS256, expiry, algorithm pinning), scrypt passwords, admin/agent roles, actor taken from the token. Off by default for local demo; the server **refuses to start** in production without it |
| 2 | Live Socket.IO feed had no access control | Same token required when login is on |
| 3 | Meta token typed in the CRM was stored in plain text in SQLite | Stored AES-256-GCM encrypted when `APP_ENCRYPTION_KEY` is set; otherwise kept in memory only. Old plain values still read and are upgraded |
| 4 | `.env.example` shipped a pre-filled verify token and defaulted to REAL mode | Blank verify token; defaults to `WHATSAPP_PROVIDER=mock` |
| 5 | Graph API default v21.0 (Meta's current version is v26.0, released 29 Jul 2026) | Default v26.0; a warning appears if an old version is configured |
| 6 | Easy-to-make Meta config mistakes failed silently | Validator: Phone Number ID vs phone number, "Bearer " prefix, quotes, http/localhost webhook URL, missing app secret, placeholder verify token, version format. Runs at startup, in `npm run check:meta`, and at `GET /api/connection/cloud/config-check`. Never prints values |
| 7 | CORS allowed any localhost and `file://` even on a live server | Production allows only `CORS_ORIGINS`. CORS errors now return JSON |
| 8 | Every route accepted 50 MB bodies; no rate limit or security headers | 1 MB default, 50 MB only on the import routes; per-IP rate limits (login much stricter); security headers; webhook exempt from limits |
| 9 | Server errors returned HTML, which the CRM could not read | JSON error and 404 handlers; frontend maps 401/403/413/429/5xx to clear messages |
| 10 | `npm run db:migrate` pointed to a missing file; no migration tracking | Versioned, additive-only migrations, one transaction each (rolled back on error), snapshot backup before changing a database that has data |
| 11 | No way to send after the 24-hour window | `POST /api/messages/template` (approved templates) with validation |
| 12 | Call webhook events were only printed | Stored exactly as received in `call_events`; provider call ID now saved on the call row |
| 13 | `POST /api/calls/:id/status` accepted any text and unknown IDs | Validated (400/404) |
| 14 | Risk of messaging real customers during testing | `SEND_ALLOWLIST` guard on messages, templates, calls and video links. Read receipts to customers are opt-in (`SEND_READ_RECEIPTS`) |
| 15 | CRM could show demo data as if live when login blocked it | If the backend requires login and no token is set, the CRM stays in demo mode and says why |
| 16 | `/health` did not state demo vs real | Added `integration: demo/real`, `authRequired`, `sendAllowlistActive` (additive fields) |

### Not done, with reasons
| Item | Status |
|---|---|
| **PostgreSQL** | **Not configured and not used.** The project uses SQLite (`data/whatsapp.db`) via Node's built-in `node:sqlite`. Moving to PostgreSQL means rewriting the synchronous data layer (about 330 lines plus every route that calls it) to async. I cannot run PostgreSQL here, so shipping that port untested would break your "do not claim untested features work" rule. The new versioned-migration system is the foundation for it. SQLite with backups is adequate for one backend server |
| **Redis** | **Not required, not added.** Login is stateless (JWT), the rate limiter is in-memory, Socket.IO runs on one instance, Meta retries failed webhooks itself. Redis becomes necessary only with multiple backend instances (Socket.IO adapter, shared rate limits) or a background job queue for large campaigns |
| Login screen in the CRM | Needs a new page, which your rules forbid without approval. Interim: `npm run auth:token` + `AIJEWEL_API_TOKEN` in `js/config.js` |
| File uploads / recordings | None exist. Inbound images/documents are saved as a text placeholder only (download needs Graph media API plus storage; not built). Meta provides **no** call recordings, and `/api/calls/:id/recording` correctly returns 501 |
| Voice calling | Cannot complete: needs Meta Calling API approval and a WebRTC client that supplies an SDP offer. Left disabled; video falls back to a meeting-link message |
| Contact association | Leads and WhatsApp contacts are separate tables with no database link between them. Unchanged |
| Mock-only CRM modules | Campaigns, Reports, Notifications, Users page, Voice Bot, the dashboard "Campaign Performance" chart and the "DEMO_MODE=true" footer text are still demo. Left as is (changing them changes UI/text) |
| Unofficial QR mode (Baileys) | Left in place (removing it would delete a feature). It breaks WhatsApp's terms and can get a number banned; use the official Cloud API for the business number |
| Stale docs | `CONNECTION_REPORT.md` and the original backend README contain outdated statements; a banner now points to this file |

## 2. Files changed

**Frontend** (`aijewel-crm-demo`): `js/api.js` (auth header, error mapping, socket token), `js/config.js` (token setting, comment only), new `tests/api.test.js`.
Byte-identical to your original: `index.html`, `js/app.js`, `js/data.js`, `css/style.css`. No UI, color, font, layout, page, button or text change.

**Backend** (`whatsapp-integration`)
- New: `src/auth/auth.ts`, `src/auth/bootstrap.ts`, `src/routes/auth.routes.ts`, `src/middleware/security.ts`, `src/utils/secrets.ts`, `src/utils/metaConfig.ts`, `src/utils/sendGuard.ts`, `src/db/migrations.ts`, `src/db/migrate.ts`, `scripts/auth-token.ts`, `test/unit.test.ts`
- Edited: `src/index.ts`, `src/config.ts`, `src/connection/state.ts`, `src/db/db.ts`, `src/db/repo.ts`, `src/realtime/socket.ts`, `src/utils/cors.ts`, `src/webhooks/whatsapp.webhook.ts`, `src/routes/{conversations,calls,connection,leads,calendar,kb,ai}.routes.ts`, `scripts/meta-check.ts`, `test/webhook.test.ts`, `package.json` (scripts and `engines` only), `.env.example`, `.gitignore`, `README.md` (banner only)
- **No new npm dependencies**; `package-lock.json` is unchanged.

New database tables (additive): `users`, `call_events`, `schema_migrations`. Existing tables and rows are untouched.

## 3. Test results (this environment)
| Suite | Command | Result |
|---|---|---|
| Original webhook/send/status tests (before any change) | `npm run test:webhook` | 48 passed |
| Same suite after changes, with 22 new checks (templates, allowlist, call events, call status, read receipts) | `npm run test:webhook` | **70 passed, 0 failed** |
| New unit tests: encryption, passwords, JWT, roles, Meta config checks, allowlist, rate limiter, CORS, migrations on a real SQLite file | `npm run test:unit` | **61 passed, 0 failed** |
| Frontend connection layer (real `api.js`, fake fetch/Socket.IO) | `node tests\api.test.js` | **15 passed, 0 failed** |
| Migration CLI on a copy of an old-schema database | `npm run db:migrate` | Rows preserved, backup written, 2 migrations applied |
| Secret scan of the deliverable | grep | No tokens or keys found |

## 4. What was NOT verified
- The server was never started here (Express/axios/Socket.IO are not installed and there is no network). The tests run your real handlers and database with stand-ins for those packages and a simulated Graph API, so they prove **our logic**, not that your Meta account works.
- No real Meta call, webhook delivery, or WhatsApp message was made.
- `tsc` full type-check could not complete without `@types/*`; after fixing two genuine errors it reported only missing-package noise. Please run `npm run build` once on your machine.
- Leads, calendar, KB, dashboard routes were not executed.
- No PostgreSQL or Redis testing (neither is used).

## 5. Remaining manual setup
See `WINDOWS_SETUP.md`: Meta app, WABA, Phone Number ID, permanent token, app secret, webhook with the `messages` field subscribed, public HTTPS address, test recipients, template approval, business verification, and (optionally) Calling API approval.

## 6. Follow-up functionality fixes (12 Oct 2026)
- Customers page `+ Add Customer` now opens the existing add form and saves the record as `CONVERTED` through the existing leads API/database when the backend is connected; local demo mode saves it in browser storage.
- Leads `Import CSV` in local demo mode now opens a real CSV file picker, validates Name and Phone columns, skips duplicate phone numbers, and imports actual rows rather than generating simulated contacts.
- Leads `Export` in local demo mode now downloads an actual CSV file; connected mode continues exporting from the backend database.
- WhatsApp `AI Reply` now generates a reply using the configured backend AI service and immediately submits it to the currently selected conversation. It reports errors rather than claiming delivery. Real delivery still depends on a configured Meta WhatsApp provider; mock/demo mode does not send to a real phone.
- Rechecked frontend JavaScript syntax and ran `node aijewel-crm-demo/aijewel-crm-demo/tests/api.test.js`: 15 passed, 0 failed. Backend integration tests could not be rerun in this environment because dependencies are not installed and network access is unavailable. Real Meta/Anthropic credentials and webhook configuration are still required for real messages.
