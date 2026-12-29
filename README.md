# PBD Construction — Site Management ERP

Site ERP for **PBD Construction, Tapovan (Uttarakhand)** · GSTIN `05DIJPS9240G1ZY` · Owner: Durvesh Singh.

It covers labour attendance and payroll, daily labour profit/loss, measurement calculators, petty contractors, material (PO/GRN/stock/transfers), tools, expenses, client RA bills, GST and Tally export, DPR PDFs, GPS geofence attendance, alerts, no-code automation rules, WhatsApp, and a Hindi/Hinglish voice assistant.

- **Stack:** Next.js 16 (static-export PWA) + Node.js 20+/Express 5 API + PostgreSQL 17, all in one repo.
- **UI:** Hindi (Devanagari) labels, with common terms in English (Site, Bill, Stock, Report). Mobile-first screens for site staff and a dense desktop dashboard for the owner/office. The look is a traditional square ERP: borders, tables, solid colours.

---

## 1. Quick start (one command)

Requirements: **Node.js 20 or newer** (tested on 24) and internet for the first `npm install`. Nothing else is needed: if `DATABASE_URL` is empty, a bundled PostgreSQL is started automatically.

```bash
npm install
npm start
```

Open **http://localhost:4000**. If another program already uses port 4000, startup stops with a message: set `PORT=4010` (or any free port) in `.env`. On the first run `npm start`:

1. creates `.env` from `.env.example` with a random `ENCRYPTION_KEY` and database password,
2. starts the bundled PostgreSQL (data in `./data/pg`, UTF-8),
3. runs the migrations and creates the `owner` login (password from `OWNER_INITIAL_PASSWORD`, otherwise a random one printed once in the console). With `SEED_DEMO=true` it loads demo data for 3 sites instead,
4. builds the web app (1–2 minutes, first time only),
5. serves the web app and API together on port 4000, with daily backups, alerts and automation running.

Other commands:

| Command | What it does |
|---|---|
| `npm run dev` | Next.js dev server on :3000 (hot reload), API on :4000 |
| `npm start -- --rebuild` | Rebuild the web app, then start |
| `npm test` | All server tests + the end-to-end munshi flow (see §12) |
| `npm run backup` | Take a backup now |
| `npm run restore -- data/backups/<file>.json.gz` | Restore a backup (asks for confirmation) |

### With Docker (alternative)

```bash
cp .env.example .env      # set ENCRYPTION_KEY (64 hex chars) and DB_PASSWORD
docker compose up -d --build
```

This runs Postgres 17 and the app on http://localhost:4000. The Docker image also includes `pg_dump`, so each backup additionally writes a native `.dump` file.

### Phones need HTTPS

Mobile browsers allow **location, microphone, camera, service worker (offline) and "Install app" only over HTTPS** (or `localhost`). For real use, put the app behind HTTPS, for example:

- a domain + **Caddy** (`caddy reverse-proxy --from erp.example.com --to localhost:4000`, which gets certificates automatically), or
- a **Cloudflare Tunnel** to `http://localhost:4000`.

Then set `COOKIE_SECURE=true` and `TRUST_PROXY=1` in `.env`.

---

## 2. Demo logins (only with `SEED_DEMO=true`, never in production)

| Role | Username | Password | Sites |
|---|---|---|---|
| Owner / Admin (Durvesh Singh) | `owner` | `Owner@1234` | all |
| Manager / Supervisor (Rakesh Negi) | `manager` | `Manager@1234` | TPV-01, LXJ-02 |
| Munshi (Mohan Lal) | `munshi1` | `Munshi@1234` | TPV-01 |
| Munshi (Sunil Rawat) | `munshi2` | `Munshi@1234` | LXJ-02, RSK-03 |
| Accountant (Pooja Bhatt) | `accountant` | `Account@1234` | all (finance) |

**Change every password after the first login** (menu → Password बदलें; the owner can reset any user under Settings → Users). The owner password is also the password for back-dated corrections.

Seed sites: **TPV-01** Ganga View Residency (Tapovan), **LXJ-02** Laxman Jhula Commercial Complex, **RSK-03** Rishikesh Bypass Villa, and **WH-TPV** Tapovan Godown (warehouse). The seed includes ~30 workers, vendors, materials, BOQ items, stages, and 10 days of attendance, measurements, GRNs, consumption, expenses, DPRs, advances and payments.

---

## 3. Environment variables (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 4000 | HTTP port |
| `DATABASE_URL` | *(empty)* | PostgreSQL URL. Empty = bundled PostgreSQL |
| `EMBEDDED_PG_PORT` / `EMBEDDED_PG_PASSWORD` | 54329 / random | Bundled PostgreSQL settings |
| `ENCRYPTION_KEY` | random on first run | 64 hex chars. Encrypts the WhatsApp session (AES-256-GCM). **Back it up**: if it is lost, WhatsApp has to be re-linked |
| `COOKIE_SECURE` | false | `true` when served over HTTPS |
| `TRUST_PROXY` | — | `1` when behind one reverse proxy |
| `SESSION_HOURS` | 336 | Login session length (14 days) |
| `DATA_DIR` / `BACKUP_DIR` | data / data/backups | Uploads, backups and bundled DB |
| `BACKUP_CRON` / `BACKUP_KEEP_DAYS` | `30 2 * * *` / 30 | Daily backup time (IST) and retention |
| `UPLOAD_MAX_MB` | 8 | Max photo/PDF size |
| `COMPANY_*` | PBD values | Printed on PDFs |
| `OPENAI_API_KEY` | *(empty)* | Optional. The app works fully without it |
| `OPENAI_MODEL` / `OPENAI_MODEL_SMART` / `OPENAI_VISION_MODEL` / `OPENAI_TRANSCRIBE_MODEL` | gpt-5-nano / gpt-5-mini / gpt-5-mini / gpt-4o-mini-transcribe | See §9 |
| `OPENAI_DAILY_TOKEN_BUDGET` | 400000 | Hard daily cap; after it the assistant falls back to forms |
| `WA_ENABLED` / `WA_DAILY_LIMIT` / `WA_MIN_GAP_SECONDS` | true / 60 / 8 | WhatsApp on/off, messages per day, gap between messages |

Secrets live only in `.env` / the environment. `.env` is git-ignored.

---

## 4. Roles (enforced on every API route, not only in the UI)

| Area | Owner | Manager | Munshi | Accountant |
|---|---|---|---|---|
| Sites | all, create/edit, plan & budget | assigned: view, stage progress | own: view | all: view |
| Attendance, OT | ✔ | ✔ | ✔ | view |
| Advance / kharchi | ✔ | ✔ | ✔ | ✔ |
| Labour payments | ✔ | view | view | ✔ |
| Dihadi / rates change | ✔ | — | — | ✔ |
| Measurements, daily P&L | ✔ | ✔ | ✔ | view |
| Material in/use, transfer | ✔ | ✔ | ✔ | GRN |
| PO | approve | create | — | approve |
| Expenses | ✔ | ✔ | ✔ | ✔ (+paid/pending) |
| DPR + photos | ✔ | ✔ | ✔ | view |
| Petty contractors | ✔ | MB / view | — | bills, payments |
| RA bills, GST, ledger, Tally | ✔ | — | — | ✔ |
| Site P&L (money) | ✔ | — | — | ✔ |
| GPS tracking map | ✔ | assigned sites | — | — |
| Automation, WhatsApp, users, settings, day lock, backups, audit | ✔ | — | — | — |

Managers and munshis only see and write data for their assigned sites. Checks are done server-side in `server/src/lib/route.js` (role) and `middleware/auth.js` (site), and are tested in `server/test/api-permissions.test.js`.

---

## 5. Modules

1. **Sites / Projects:** GPS location and geofence radius, budget, contract value, BOQ, stages (khudai, foundation, chinai, plaster, shuttering, plumbing, finishing) with plan vs actual, delay days and delay alerts.
2. **Labour:** workers by type (mistri, beldar, helper…), daily attendance (P / H / A), dihadi, overtime (default OT rate = dihadi ÷ 8 per hour), advance/kharchi, payments, and payroll by rate: `balance = earned − advance − kharchi − paid`.
3. **Daily Profit / Loss:** the munshi marks attendance and, in the evening, enters the measurement × rate. `Work value − dihadi = profit/loss`. Example: mistri 1000 + labour 500 = 1500; 200 sqft plaster × 10 = 2000; **profit 500**. Each worker's wage is split equally across the measurements whose team they were on that day. Reports are by site, work type, mistri, worker and date, with average output per manday.
4. **Measurement calculators:** brickwork, plaster, tiles, flooring, concrete (PCC/RCC), excavation (khudai), shuttering, steel, and generic rft/sqft/cft/nos. Input in feet (`10'6"` accepted) or metres; the result is saved into the measurement entry. See §10 for formulas.
5. **Petty contractors:** measurement book, rate-based bill from un-billed MB entries (with deduction), payments, statement with running balance.
6. **Material:** PO (draft → approved → received), GRN with GST, consumption at weighted average rate, stock per site and godown, units (bag, bora, ton, cft, nag…), low-stock alert with a one-click **draft PO**, and site-to-site **transfer that the sender dispatches and a different person at the receiving site confirms** (shortage recorded).
7. **Tools & assets:** register, current site and holder, issue / return / transfer / repair / lost, history.
8. **Expenses:** material, labour, machinery/rent, chai-nashta, bhada, misc; bill photo; paid/pending.
9. **Client billing:** RA bills from measured work linked to BOQ items (site sqft is converted to BOQ sqm automatically), GST, retention, TDS, received and pending, tax-invoice PDF.
10. **Accounts:** GST summary (output − input), party ledgers (vendor, contractor, client, worker), vendor dues, Tally export (§11).
11. **DPR:** daily progress, notes, photos, and a **PDF DPR per site per day** generated automatically from the DPR plus attendance, measurements, material and expenses.
12. **GPS attendance & tracking:** see §7.
13. **Alerts:** pending payments and advances, delays, low stock, missing daily entry, cost overrun, per-site **health score** (0–100 with reasons), and a next-day labour suggestion.
14. **Reports:** daily / weekly / monthly / custom, each exportable to **Excel, CSV and PDF**. The owner can also export the whole database to one Excel file (Settings).
15. **AI assistant:** see §9.
16. **Automation rules:** see §8.
17. **WhatsApp:** see §8.

---

## 6. Data safety rules

- **All money, GST, salary and stock maths** is deterministic server code using exact decimal arithmetic (`server/src/lib/money.js`, BigInt-based, no float drift) and SQL `NUMERIC` aggregates. Amounts the client sends are ignored and recomputed. The AI never computes or writes money values.
- **Audit log** of every create, edit and delete: who, when, source (`ui`, `ai`, `sync`, `automation`, `gps`, `system`), and old and new values (changed fields only). Logins, exports, day locks and sent messages are recorded too. The owner sees it under Settings → Audit, or in the `audit` report.
- **Same-day entries** (IST) can be edited without a password. **Back-dated** create/edit/delete needs the **owner's password** (prompted automatically). Exception: an entry made offline on its own day and synced later.
- **Day lock:** the owner can lock a day for one site or all sites. Nobody can change locked days until the owner unlocks them.
- **Validation** blocks empty or abnormal values: dates in the future or older than 365 days, dihadi outside ₹100–₹3000, OT over 8 h, rate ≤ 0 or above ₹50,000/unit, qty above 100,000, a single expense over ₹5 lakh, an advance over ₹50,000, and negative stock. Limits are editable in Settings.
- **Backups:** an automatic daily backup at 02:30 IST to `data/backups/` (gzipped JSON of every table, plus a `pg_dump` file when available), kept 30 days. **Copy `data/backups` to another disk or the cloud regularly.**
- **Restore:**
  1. Stop the app (`Ctrl+C`).
  2. Run `npm run restore -- data/backups/pbd-backup-YYYY-MM-DDTHH-MM-SS.json.gz` and type `YES` when asked. A safety backup of the current data is taken first.
  3. Run `npm start`.
  4. With Docker: `docker compose exec app node server/src/scripts/restore.js data/backups/<file> --yes`, or for a `.dump` file: `pg_restore --clean -d "$DATABASE_URL" <file>.dump`.
- **Data ownership:** everything is in your own PostgreSQL. Settings → Data export downloads every table as Excel, and every report exports to Excel, CSV or PDF.

---

## 7. Offline use and GPS: what browsers allow

### Offline entries (no duplicates)
The app is an installable PWA (Chrome menu → *Add to Home screen* / *Install app*). The service worker caches the whole app, and keeps the last data seen (worker list, materials…) for offline use.

When there is no network, each entry form saves to **IndexedDB on the phone** with a unique `Idempotency-Key`. Entries are sent when the network returns: through the page's `online` event, every 30 seconds, and through Background Sync in Chrome/Android even if the app was closed. The server stores the first response for each key, so retries return the same record and **never create a duplicate**. Entries the server rejects (for example a locked day) stay on the **Offline Sync** page with the reason, so they can be fixed or removed. The assistant itself needs network; forms do not.

### GPS geofence attendance
Each site has a centre (lat/lng) and a radius. The owner turns tracking on for an employee (Workers page) and shares their **personal tracking link** (`/track/?t=…`, WhatsApp share button). The employee opens it once, taps *Tracking शुरू करें* and allows location.

- While the page is open, the phone sends a location fix about every 15–60 s (batched and buffered offline).
- The **server** decides: entering a fence marks attendance **in** (with late minutes against shift start). Leaving needs 2 consecutive fixes more than 40 m beyond the radius (hysteresis), then marks **out**. Fixes worse than 150 m accuracy are ignored. If no fix arrives for 45 minutes while inside, the visit closes at the last fix seen (`signal_lost`).
- The owner sees a **live map** (OpenStreetMap), and for any employee and day the **route, the time they reached and left each site, and gaps** where tracking paused.

**Limits:** browsers do **not** allow a website or PWA to track location in the background. On Android Chrome and iPhone Safari, location stops when the screen locks, the user switches app, or the browser is closed. There is no web standard for background geolocation as of 2026. The tracking page therefore asks for a **Screen Wake Lock** (keeps the screen on), shows clear instructions (keep the page open and the phone on charge), buffers fixes offline, closes visits safely when the signal is lost, and shows the owner every gap. This is the most reliable option a browser allows. If you need true all-day background tracking, wrap the same tracking page in a small Android app (Capacitor or a Trusted Web Activity with a background-location plugin) that posts to the same `/api/track/:token/points` endpoint; the server side needs no change. iPhone browsers allow no background tracking at all.

---

## 8. Automation rules and WhatsApp

**Rules** (owner → Automation) are "if this, then that" with no code. You choose a trigger (with numbers such as count, days, amount, time), then one or more actions (WhatsApp message, in-app alert, reminder). Messages are templates with `{employee}`, `{site}`, `{count}`, `{amount}` and similar.

- **Triggers:** late arrival N times in D days, absent streak, low manpower today, low stock, payment due (vendor / client / contractor) older than N days, high advance, budget overrun, stage delay, missing daily entry by a time, expense spike, daily report at a time.
- **Execution:** rules run every 15 minutes, and right away after relevant events (for example after attendance is saved).
- **Cooldown:** each rule has a cooldown per matching item (for example "Pappu late" at most once a week).
- **Test:** the *Test* button shows exactly what would be sent without sending.
- **History:** every run is logged and audited with source `automation`.

**11 ready-made rules ship enabled**, except the daily report which ships off:
1. Worker late 10 times in 30 days → WhatsApp to owner + alert
2. Low stock → alert + WhatsApp
3. No attendance/DPR by 7 pm → alert + WhatsApp
4. Vendor payment pending over 30 days → alert + reminder
5. Client RA bill unpaid over 30 days → WhatsApp + alert
6. Worker advance over ₹5,000 → alert
7. Site cost 10% ahead of progress → WhatsApp + critical alert
8. Stage more than 3 days late → alert
9. Worker absent 3 days → alert
10. One-day site expense over ₹20,000 → WhatsApp
11. Daily summary at 8 pm → WhatsApp (off by default)

**WhatsApp** uses **Baileys** (`baileys` 6.7.x, WhiskeySockets). I chose it as the most actively maintained Node library for WhatsApp Web multi-device; it is a plain WebSocket client, so no Chrome/Puppeteer is needed, unlike `whatsapp-web.js`.

- **Linking:** the owner opens WhatsApp → *Connect*, then on the phone goes to WhatsApp → *Linked devices* → *Link a device* and scans the QR shown in the browser.
- **Session storage:** the session is stored in PostgreSQL, **encrypted with AES-256-GCM** using `ENCRYPTION_KEY`, and reconnects automatically after restarts and network drops. If WhatsApp logs the device out, the page shows "disconnected" with a reconnect button.
- **Finding contacts:** by name across WhatsApp contacts, staff, workers, contractors and vendors, or by phone number. `owner` means the owner's number from Settings.
- **Ban protection:** one message at a time, at least 8 s apart with random jitter, at most `WA_DAILY_LIMIT` (60) per day; extra messages are logged as `blocked_limit`.
- **Log:** every message is logged (sent / failed / not connected / limit) on the WhatsApp page.
- **Note:** this uses an unofficial client on the owner's personal number. Keep volumes low and send only to people who know you. For high volume, WhatsApp's official Cloud API is the safer route.

---

## 9. AI assistant (optional, owner's own OpenAI key)

A chat-bubble button sits on every screen. Tap it, then speak in Hindi/Hinglish or type, for example: "Ramesh Suresh हाज़िर", "चाय 200 खर्चा", "cement 10 bag laga", "Mahesh ko 500 kharchi", "is site pe kitna kharcha hua?", "aaj fayda hua ya nuksan?".

How it keeps tokens low and data safe:

1. **Speech to text** runs in the browser (Web Speech API, `hi-IN`) at no cost. Server transcription (`gpt-4o-mini-transcribe`) is only a fallback for browsers without it, and only when a key is set.
2. A **free rule-based Hinglish/Devanagari parser** understands the common commands with **zero tokens**. Without a key, the assistant still handles these, and every form works normally.
3. Only when the parser fails does the app make **one function-calling request**: model **`gpt-5-nano`**, minimal reasoning, a one-line system prompt, role-filtered tools, and **no database rows sent**. If the answer is unusable it retries once with `gpt-5-mini`. Repeated phrases are served from a cache (`ai_cache`, 30 days). A daily token cap applies.
4. The model only picks the intent and the spoken words. **Names, materials, quantities, wages and totals are resolved and computed by the server**, using the same code as the forms. The user sees a **confirm screen** with the server-computed preview, and nothing is saved until they tap *हाँ, Save करें*. Saving calls the normal API with `X-Source: ai`, so the audit log shows it came from the assistant. Questions ("kitna kharcha") are answered from SQL with a fixed template, not by the model.
5. **Bill/challan photo** (Material → माल आया → *Bill photo से भरें*): sent once to `gpt-5-mini` (vision, image resized to 1280 px). It suggests date, vendor, items, qty and rate; the server matches the items to your material list, recomputes all totals, and flags any mismatch with the printed total. A human confirms before the GRN is saved.
6. **Daily/weekly summary:** facts are computed by the server. The AI only rewrites them as Hinglish text when a key is set, and is told not to change numbers.

**Model choice (pricing per 1M tokens, checked November 2026):** gpt-5-nano is $0.05 input / $0.40 output, and gpt-5-mini is $0.25 / $2.00. Nano is the cheapest current model that does reliable function calling. Mini is used for Hindi fallback and bill images, where reading quality matters. A typical command costs well under ₹0.01, and most commands cost nothing (parser or cache). Prices change, so confirm on OpenAI's pricing page; every model is configurable through `.env`.

---

## 10. Measurement formulas (IS 1200 method of measurement + common CPWD/site thumb rules)

| Work | Quantity | Rules / material estimate |
|---|---|---|
| Brickwork (chinai) | L × H × T × nos (m³/cft) | Openings > 0.1 m² deducted (IS 1200 Pt 3). Modular brick 190×90×90 + 10 mm joint ⇒ 500/m³; traditional 230×110×75 ⇒ ≈408/m³; +5% breakage. Mortar wet = volume − brick volume; dry = wet × 1.33; cement = dry ÷ (1+ratio) ÷ 0.0347 m³/bag |
| Plaster | L × H × faces × nos (m²/sqft) | IS 1200 Pt 12: opening ≤ 0.5 m² no deduction; 0.5–3 m² deduct one face, no jambs; > 3 m² deduct both faces and add jambs (2H+W)×depth. Dry mortar = area × thickness × 1.27 |
| Tiles | L × W − cut-outs | Tiles = ⌈area ÷ tile area × (1 + wastage)⌉ (5% straight, 10% diagonal), boxes |
| Flooring | L × W − cut-outs | Skirting rft = perimeter − door width; optional bed concrete materials |
| Concrete PCC/RCC | L × B × D × nos | Dry volume = wet × 1.54; nominal mixes M5 1:5:10 … M20 1:1.5:3, M25 1:1:2; cement bags, sand cft, aggregate cft; optional steel % |
| Excavation (khudai) | L × B × D | ≈100 cft per trolley |
| Shuttering | contact area | Slab L×B (+ edges), beam (B+2D)×L, column perimeter×H, footing perimeter×D |
| Steel | D²/162 kg/m × length × nos | 12 m bar count |
| Generic | rft / sqft / cft / nos | — |

Conversions: 1 m = 3.28084 ft, 1 m² = 10.7639 sqft, 1 m³ = 35.3147 cft. Amount = qty × rate (exact decimals). Material figures are estimates for planning; billing quantity is the measured qty.

---

## 11. Tally export

Accounts → Tally produces **Tally XML "Import Data"** files. This format is accepted by both Tally.ERP 9 and TallyPrime and is the most reliable one to import. Vouchers are in *Accounting Voucher* mode (ledger entries only, no stock items), which avoids stock-item mapping problems. The export contains:

- Purchase vouchers (each GRN) with Input CGST/SGST/IGST
- Sales vouchers (each RA bill) with Output GST, plus a journal for retention/TDS
- Payment vouchers (vendor payments, expenses, labour and contractor payments)
- Receipt vouchers (client receipts)

Every voucher is checked to balance before export.

Import steps:
1. Back up the Tally company.
2. Download **Masters** first, then **Vouchers**, for the same date range.
3. TallyPrime: *Alt+O → Import → Masters*, choose the masters file. Then *Import → Transactions* with the vouchers file. Tally.ERP 9: *Gateway of Tally → Import Data → Masters / Vouchers*.

Ledger names such as "Purchase - Construction Material", "Input CGST" and "Cash" are listed in `server/src/services/tally.js`, and can be renamed there to match your existing ledgers.

---

## 12. Tests

```bash
npm test                 # server suites + Playwright e2e
npm run test:unit        # server only (Vitest)
npm run test:e2e         # browser e2e only
```

The tests start their own bundled PostgreSQL (separate data folders and ports) with a fresh seeded database. Your real data is never touched.

- `server/test/calc.test.js`: unit tests for money, payroll, daily P&L (including the 1000 + 500 vs 200 × 10 example), GST and GSTIN checksum, RA bill, stock, transfers, every calculator including IS 1200 deductions, health score, labour suggestion, geofence state machine, Hindi parser, Tally voucher balance.
- `server/test/api-permissions.test.js`: role matrix on API routes, site scoping, CSRF, cookie flags, validation, back-date password, day lock, idempotent offline sync, stock and transfer rules, audit log (incl. AI source), secure uploads, GPS auto-attendance, RA and contractor bills.
- `server/test/automation.test.js`: rule triggers, cooldown, WhatsApp (mocked) / alert / reminder actions, daily limit, contact lookup, assistant without a key, backup → restore round trip.
- `server/test/api-smoke.test.js`: every read endpoint, every report in JSON/CSV/Excel/PDF, DPR PDF, Tally XML, full export.
- `e2e/munshi-daily.spec.js`: the munshi's day on a phone screen: login, attendance, expense, material use, measurement with calculator, P&L, offline entry then sync without duplicates, assistant with confirm.

---

## 13. Security (OWASP Top 10 / ASVS guidance)

- **Passwords:** Argon2id (m = 19 MiB, t = 2, p = 1; OWASP minimum), password policy, generic login errors, constant-time handling of unknown usernames. Login is rate-limited and accounts lock out with back-off after 5 failures.
- **Sessions:** random 256-bit token, only its SHA-256 stored. Cookie is `HttpOnly`, `SameSite=Strict`, and `Secure` on HTTPS. Sessions are revoked on password or role change.
- **CSRF:** SameSite=Strict, plus every write must carry the custom header `X-Requested-With`.
- **Access control:** role check and site-scope check on every API route on the server, with automated tests.
- **Injection:** only parameterised SQL (`$1…`); identifiers come from code, not users. Zod validation on every input.
- **Uploads:** size limit; type from magic bytes; images re-encoded with sharp (strips EXIF/GPS metadata and payloads); random names; stored outside the web root; served with `nosniff` and an access check.
- **Headers:** Helmet: CSP, frame-ancestors none, HSTS in production, Permissions-Policy. No stack traces in responses.
- **Rate limits:** global API, login, AI and public tracking endpoints.
- **Exports:** CSV/Excel formula-injection guard.
- **Secrets:** only in env. The WhatsApp session is encrypted at rest. Audit log for all changes.
- **Known trade-off:** the CSP allows `'unsafe-inline'` scripts, because the Next.js static export inlines its bootstrap script. There is no user-generated HTML anywhere, and React escapes all output.

---

## 14. Decisions made (no questions were asked)

- **One port, one process:** Next.js is exported as static files and served by the Express API. This is simplest to run, works offline, and avoids CORS. `npm run dev` keeps Next's dev server for development.
- **Bundled PostgreSQL** (`embedded-postgres`) so `npm start` works on a plain Windows/Linux PC without installing anything. Any real PostgreSQL 14+ works through `DATABASE_URL`.
- **Accountant sees all sites** (finance is company-wide). Managers and munshis are site-scoped.
- **Munshi may add a new labour** with an initial dihadi (common at site), but only the owner or accountant can change rates later.
- **Measurement = both work value and billing qty:** one measurement row carries the labour rate (for daily P&L) and can be linked to a BOQ item (billed at the BOQ rate, with automatic sqft↔sqm, cft↔cum conversion). Petty-contractor measurements are excluded from labour P&L.
- **Material cost** in site P&L = GRN taxable value (GST is input credit) + net transfers at stock rate. Consumption is valued at the weighted average rate.
- **Half day = 50% dihadi.** OT rate defaults to dihadi ÷ 8 per hour. Late = more than 10 minutes after shift start (default 09:00, per worker).
- **Dates are IST.** "Same day" means the same IST calendar date.
- **Transfers:** two-step: sender dispatches (stock out), a different person at the receiving site receives (stock in, shortage noted). Only the owner may do both steps.
- **PDFs** use built-in fonts, so they print "Rs." and Roman Hinglish (Devanagari needs an embedded font; you can drop a Noto Sans Devanagari TTF into `services/pdf.js` if needed). Excel and CSV keep full Unicode.
- **Server messages** are in Roman Hinglish ("Site chunein"); screen labels are in Devanagari Hindi.
- **Maps** use OpenStreetMap tiles (free, no key).

---

## 15. Project layout

```
package.json            workspaces + one-command scripts
scripts/                start.js (one command), db-bootstrap.js (bundled PG), e2e-server.js
server/
  migrations/           SQL schema
  src/lib/money.js      exact decimal maths
  src/lib/calc/         payroll, pnl, gst, stock, calculators, health (pure, unit-tested)
  src/lib/              crud (validation+audit+guards), guard (edit window/lock), geo, nlp, crypto, audit
  src/routes/           REST API per module
  src/services/         ai, automation, whatsapp, signals, alerts, finance, pdf, tally, backup, exporter
  test/                 Vitest suites
web/
  app/                  pages (one folder per screen)
  components/           AppShell (menu, auth, sync), Assistant, ui (tables, forms)
  lib/                  api (offline save), outbox (IndexedDB)
  public/sw.js          service worker (offline + background sync)
e2e/                    Playwright munshi flow
```
