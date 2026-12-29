-- PBD Construction ERP — initial schema
-- Money: NUMERIC(14,2). Quantities: NUMERIC(14,3). All maths done by deterministic server code / SQL.

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

CREATE TABLE sites (
  id            SERIAL PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  client_name   TEXT,
  client_gstin  TEXT,
  client_state_code TEXT DEFAULT '05',
  address       TEXT,
  lat           NUMERIC(10,7),
  lng           NUMERIC(10,7),
  radius_m      INTEGER NOT NULL DEFAULT 150 CHECK (radius_m BETWEEN 20 AND 5000),
  budget        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (budget >= 0),
  contract_value NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (contract_value >= 0),
  gst_rate      NUMERIC(5,2) NOT NULL DEFAULT 18,
  start_date    DATE,
  end_date      DATE,
  status        TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('planning','running','on_hold','completed')),
  is_warehouse  BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE site_stages (
  id            SERIAL PRIMARY KEY,
  site_id       INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  stage         TEXT NOT NULL,
  seq           INTEGER NOT NULL DEFAULT 0,
  planned_start DATE,
  planned_end   DATE,
  actual_start  DATE,
  actual_end    DATE,
  progress_pct  NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  budget        NUMERIC(14,2) NOT NULL DEFAULT 0,
  UNIQUE (site_id, stage)
);

CREATE TABLE boq_items (
  id          SERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  description TEXT NOT NULL,
  stage       TEXT,
  unit        TEXT NOT NULL,
  qty         NUMERIC(14,3) NOT NULL CHECK (qty >= 0),
  rate        NUMERIC(14,2) NOT NULL CHECK (rate >= 0),
  amount      NUMERIC(14,2) NOT NULL,
  UNIQUE (site_id, code)
);

CREATE TABLE employees (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  phone           TEXT,
  type            TEXT NOT NULL CHECK (type IN ('mistri','beldar','helper','operator','driver','chowkidar','staff','supervisor','munshi')),
  dihadi_rate     NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (dihadi_rate >= 0),
  ot_rate         NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (ot_rate >= 0),  -- per hour
  default_site_id INTEGER REFERENCES sites(id) ON DELETE SET NULL,
  active          BOOLEAN NOT NULL DEFAULT true,
  track_token     TEXT UNIQUE,
  tracking_enabled BOOLEAN NOT NULL DEFAULT false,
  shift_start     TIME NOT NULL DEFAULT '09:00',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  phone         TEXT,
  role          TEXT NOT NULL CHECK (role IN ('owner','manager','munshi','accountant')),
  password_hash TEXT NOT NULL,
  employee_id   INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  active        BOOLEAN NOT NULL DEFAULT true,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_sites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, site_id)
);

CREATE TABLE sessions (
  id          BIGSERIAL PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX ON sessions (user_id);

-- ---------- Labour ----------
CREATE TABLE attendance (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  date        DATE NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('P','H','A')),  -- Poora, Half, Absent
  ot_hours    NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (ot_hours BETWEEN 0 AND 12),
  rate        NUMERIC(10,2) NOT NULL CHECK (rate >= 0),
  ot_rate     NUMERIC(10,2) NOT NULL DEFAULT 0,
  amount      NUMERIC(12,2) NOT NULL,
  in_time     TIMESTAMPTZ,
  out_time    TIMESTAMPTZ,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  source      TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','gps','ai','import')),
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (employee_id, date)
);
CREATE INDEX ON attendance (site_id, date);

CREATE TABLE advances (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  date        DATE NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('advance','kharchi')),
  amount      NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON advances (employee_id, date);

CREATE TABLE labour_payments (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  date        DATE NOT NULL,
  period_from DATE,
  period_to   DATE,
  amount      NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  mode        TEXT NOT NULL DEFAULT 'cash' CHECK (mode IN ('cash','bank','upi','cheque')),
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Petty contractors ----------
CREATE TABLE contractors (
  id      SERIAL PRIMARY KEY,
  name    TEXT NOT NULL,
  phone   TEXT,
  trade   TEXT,
  gstin   TEXT,
  active  BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE contractor_bills (
  id            BIGSERIAL PRIMARY KEY,
  contractor_id INTEGER NOT NULL REFERENCES contractors(id),
  site_id       INTEGER NOT NULL REFERENCES sites(id),
  bill_no       TEXT NOT NULL UNIQUE,
  date          DATE NOT NULL,
  gross         NUMERIC(14,2) NOT NULL,
  deduction     NUMERIC(14,2) NOT NULL DEFAULT 0,
  net           NUMERIC(14,2) NOT NULL,
  note          TEXT,
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE contractor_payments (
  id            BIGSERIAL PRIMARY KEY,
  contractor_id INTEGER NOT NULL REFERENCES contractors(id),
  site_id       INTEGER NOT NULL REFERENCES sites(id),
  date          DATE NOT NULL,
  amount        NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  mode          TEXT NOT NULL DEFAULT 'cash',
  note          TEXT,
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Client billing (RA bills) ----------
CREATE TABLE ra_bills (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  bill_no     TEXT NOT NULL UNIQUE,
  seq         INTEGER NOT NULL,
  date        DATE NOT NULL,
  period_from DATE,
  period_to   DATE,
  gross       NUMERIC(14,2) NOT NULL,
  gst_rate    NUMERIC(5,2) NOT NULL,
  cgst        NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst        NUMERIC(14,2) NOT NULL DEFAULT 0,
  igst        NUMERIC(14,2) NOT NULL DEFAULT 0,
  total       NUMERIC(14,2) NOT NULL,
  retention_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  retention   NUMERIC(14,2) NOT NULL DEFAULT 0,
  tds_pct     NUMERIC(5,2) NOT NULL DEFAULT 0,
  tds         NUMERIC(14,2) NOT NULL DEFAULT 0,
  net_receivable NUMERIC(14,2) NOT NULL,
  status      TEXT NOT NULL DEFAULT 'raised' CHECK (status IN ('draft','raised','partly_paid','paid','cancelled')),
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (site_id, seq)
);

CREATE TABLE ra_bill_items (
  id          BIGSERIAL PRIMARY KEY,
  ra_bill_id  BIGINT NOT NULL REFERENCES ra_bills(id) ON DELETE CASCADE,
  boq_item_id INTEGER REFERENCES boq_items(id),
  description TEXT NOT NULL,
  unit        TEXT NOT NULL,
  prev_qty    NUMERIC(14,3) NOT NULL DEFAULT 0,
  qty         NUMERIC(14,3) NOT NULL,
  rate        NUMERIC(14,2) NOT NULL,
  amount      NUMERIC(14,2) NOT NULL
);

CREATE TABLE client_receipts (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  ra_bill_id  BIGINT REFERENCES ra_bills(id),
  date        DATE NOT NULL,
  amount      NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  mode        TEXT NOT NULL DEFAULT 'bank',
  ref         TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Measurements (daily work / MB / billing source) ----------
CREATE TABLE measurements (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  date        DATE NOT NULL,
  work_type   TEXT NOT NULL,
  stage       TEXT,
  calc_type   TEXT NOT NULL DEFAULT 'manual',
  dims        JSONB NOT NULL DEFAULT '{}',
  qty         NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  unit        TEXT NOT NULL,
  rate        NUMERIC(12,2) NOT NULL CHECK (rate >= 0),
  amount      NUMERIC(14,2) NOT NULL,
  mistri_id   INTEGER REFERENCES employees(id),
  team        INTEGER[] NOT NULL DEFAULT '{}',
  contractor_id INTEGER REFERENCES contractors(id),
  contractor_bill_id BIGINT REFERENCES contractor_bills(id),
  boq_item_id INTEGER REFERENCES boq_items(id),
  ra_bill_id  BIGINT REFERENCES ra_bills(id),
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON measurements (site_id, date);

-- ---------- Material ----------
CREATE TABLE vendors (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  phone      TEXT,
  gstin      TEXT,
  state_code TEXT DEFAULT '05',
  address    TEXT,
  active     BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE materials (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  unit       TEXT NOT NULL CHECK (unit IN ('bag','bora','ton','kg','cft','cum','nag','sqft','rft','ltr','trolley','brass','piece','box','meter')),
  category   TEXT,
  hsn        TEXT,
  gst_rate   NUMERIC(5,2) NOT NULL DEFAULT 18,
  min_stock  NUMERIC(14,3) NOT NULL DEFAULT 0,
  reorder_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  last_rate  NUMERIC(12,2) NOT NULL DEFAULT 0,
  preferred_vendor_id INTEGER REFERENCES vendors(id),
  active     BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE purchase_orders (
  id          BIGSERIAL PRIMARY KEY,
  po_no       TEXT NOT NULL UNIQUE,
  vendor_id   INTEGER REFERENCES vendors(id),
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  date        DATE NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','partly_received','received','cancelled')),
  auto        BOOLEAN NOT NULL DEFAULT false,
  subtotal    NUMERIC(14,2) NOT NULL DEFAULT 0,
  gst         NUMERIC(14,2) NOT NULL DEFAULT 0,
  total       NUMERIC(14,2) NOT NULL DEFAULT 0,
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE po_items (
  id          BIGSERIAL PRIMARY KEY,
  po_id       BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  qty         NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  rate        NUMERIC(12,2) NOT NULL CHECK (rate >= 0),
  gst_rate    NUMERIC(5,2) NOT NULL DEFAULT 0,
  amount      NUMERIC(14,2) NOT NULL,
  received_qty NUMERIC(14,3) NOT NULL DEFAULT 0
);

CREATE TABLE grns (
  id          BIGSERIAL PRIMARY KEY,
  grn_no      TEXT NOT NULL UNIQUE,
  po_id       BIGINT REFERENCES purchase_orders(id),
  vendor_id   INTEGER REFERENCES vendors(id),
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  date        DATE NOT NULL,
  challan_no  TEXT,
  bill_no     TEXT,
  vehicle_no  TEXT,
  subtotal    NUMERIC(14,2) NOT NULL DEFAULT 0,
  cgst        NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst        NUMERIC(14,2) NOT NULL DEFAULT 0,
  igst        NUMERIC(14,2) NOT NULL DEFAULT 0,
  total       NUMERIC(14,2) NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending','partly_paid','paid')),
  photo_id    BIGINT,
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE grn_items (
  id          BIGSERIAL PRIMARY KEY,
  grn_id      BIGINT NOT NULL REFERENCES grns(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  qty         NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  rate        NUMERIC(12,2) NOT NULL CHECK (rate >= 0),
  gst_rate    NUMERIC(5,2) NOT NULL DEFAULT 0,
  amount      NUMERIC(14,2) NOT NULL,
  gst_amount  NUMERIC(14,2) NOT NULL DEFAULT 0
);

-- Every stock change is one row. Stock = SUM(qty) per (site, material).
CREATE TABLE stock_moves (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  material_id INTEGER NOT NULL REFERENCES materials(id),
  date        DATE NOT NULL,
  qty         NUMERIC(14,3) NOT NULL CHECK (qty <> 0),
  kind        TEXT NOT NULL CHECK (kind IN ('grn','consume','transfer_out','transfer_in','adjust','opening')),
  rate        NUMERIC(12,2) NOT NULL DEFAULT 0,
  ref_type    TEXT,
  ref_id      BIGINT,
  stage       TEXT,
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON stock_moves (site_id, material_id);

CREATE TABLE material_requests (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  material_id INTEGER NOT NULL REFERENCES materials(id),
  qty         NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  needed_by   DATE,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','ordered','rejected','fulfilled')),
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE transfers (
  id            BIGSERIAL PRIMARY KEY,
  from_site_id  INTEGER NOT NULL REFERENCES sites(id),
  to_site_id    INTEGER NOT NULL REFERENCES sites(id),
  material_id   INTEGER NOT NULL REFERENCES materials(id),
  qty           NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  received_qty  NUMERIC(14,3),
  date          DATE NOT NULL,
  status        TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','dispatched','received','cancelled')),
  dispatched_by INTEGER REFERENCES users(id),
  dispatched_at TIMESTAMPTZ,
  received_by   INTEGER REFERENCES users(id),
  received_at   TIMESTAMPTZ,
  note          TEXT,
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_site_id <> to_site_id)
);

CREATE TABLE vendor_payments (
  id         BIGSERIAL PRIMARY KEY,
  vendor_id  INTEGER NOT NULL REFERENCES vendors(id),
  site_id    INTEGER REFERENCES sites(id),
  grn_id     BIGINT REFERENCES grns(id),
  date       DATE NOT NULL,
  amount     NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  mode       TEXT NOT NULL DEFAULT 'bank',
  ref        TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Tools / assets ----------
CREATE TABLE tools (
  id            SERIAL PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  category      TEXT,
  site_id       INTEGER REFERENCES sites(id),
  issued_to     INTEGER REFERENCES employees(id),
  status        TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','issued','repair','lost','scrapped')),
  purchase_date DATE,
  value         NUMERIC(12,2) NOT NULL DEFAULT 0
);

CREATE TABLE tool_moves (
  id          BIGSERIAL PRIMARY KEY,
  tool_id     INTEGER NOT NULL REFERENCES tools(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('issue','return','transfer','repair','lost')),
  from_site_id INTEGER REFERENCES sites(id),
  to_site_id  INTEGER REFERENCES sites(id),
  employee_id INTEGER REFERENCES employees(id),
  date        DATE NOT NULL,
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Files ----------
CREATE TABLE files (
  id          BIGSERIAL PRIMARY KEY,
  stored_name TEXT NOT NULL UNIQUE,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  site_id     INTEGER REFERENCES sites(id),
  entity      TEXT,
  entity_id   BIGINT,
  caption     TEXT,
  uploaded_by INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON files (entity, entity_id);

-- ---------- Expenses ----------
CREATE TABLE expenses (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  date        DATE NOT NULL,
  category    TEXT NOT NULL CHECK (category IN ('material','labour','machinery','chai_nashta','bhada','misc')),
  amount      NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  description TEXT,
  paid_to     TEXT,
  status      TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid','pending')),
  mode        TEXT NOT NULL DEFAULT 'cash',
  photo_id    BIGINT REFERENCES files(id),
  vendor_id   INTEGER REFERENCES vendors(id),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON expenses (site_id, date);

-- ---------- DPR ----------
CREATE TABLE dprs (
  id          BIGSERIAL PRIMARY KEY,
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  date        DATE NOT NULL,
  weather     TEXT,
  work_done   TEXT NOT NULL,
  issues      TEXT,
  next_plan   TEXT,
  stage       TEXT,
  progress_pct NUMERIC(5,2),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (site_id, date)
);

-- ---------- Corrections / locks ----------
CREATE TABLE day_locks (
  site_id   INTEGER NOT NULL DEFAULT 0, -- 0 = all sites
  date      DATE NOT NULL,
  locked_by INTEGER REFERENCES users(id),
  locked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, date)
);

CREATE TABLE audit_log (
  id         BIGSERIAL PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id    INTEGER REFERENCES users(id),
  user_name  TEXT,
  source     TEXT NOT NULL DEFAULT 'ui' CHECK (source IN ('ui','ai','automation','system','sync','gps')),
  action     TEXT NOT NULL CHECK (action IN ('create','update','delete','login','logout','lock','unlock','export','restore','send')),
  entity     TEXT NOT NULL,
  entity_id  TEXT,
  site_id    INTEGER,
  old_value  JSONB,
  new_value  JSONB,
  ip         TEXT
);
CREATE INDEX ON audit_log (entity, entity_id);
CREATE INDEX ON audit_log (at);

CREATE TABLE idempotency_keys (
  key        TEXT PRIMARY KEY,
  user_id    INTEGER,
  status     INTEGER NOT NULL,
  response   JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- GPS ----------
CREATE TABLE gps_points (
  id          BIGSERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  at          TIMESTAMPTZ NOT NULL,
  lat         NUMERIC(10,7) NOT NULL,
  lng         NUMERIC(10,7) NOT NULL,
  accuracy    NUMERIC(8,1),
  site_id     INTEGER REFERENCES sites(id),
  client_id   TEXT,
  UNIQUE (employee_id, client_id)
);
CREATE INDEX ON gps_points (employee_id, at);

CREATE TABLE site_visits (
  id          BIGSERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  site_id     INTEGER NOT NULL REFERENCES sites(id),
  entered_at  TIMESTAMPTZ NOT NULL,
  left_at     TIMESTAMPTZ,
  last_seen   TIMESTAMPTZ NOT NULL,
  close_reason TEXT
);
CREATE INDEX ON site_visits (employee_id, entered_at);

-- ---------- Alerts / automation ----------
CREATE TABLE alerts (
  id         BIGSERIAL PRIMARY KEY,
  dedupe_key TEXT UNIQUE,
  type       TEXT NOT NULL,
  severity   TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
  site_id    INTEGER REFERENCES sites(id),
  message    TEXT NOT NULL,
  data       JSONB,
  for_role   TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at    TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ
);

CREATE TABLE automation_rules (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  enabled     BOOLEAN NOT NULL DEFAULT true,
  trigger     TEXT NOT NULL,
  params      JSONB NOT NULL DEFAULT '{}',
  actions     JSONB NOT NULL DEFAULT '[]',
  cooldown_hours INTEGER NOT NULL DEFAULT 24,
  builtin     BOOLEAN NOT NULL DEFAULT false,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_run_at TIMESTAMPTZ
);

CREATE TABLE automation_runs (
  id        BIGSERIAL PRIMARY KEY,
  rule_id   INTEGER NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  match_key TEXT NOT NULL,
  at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  result    JSONB
);
CREATE INDEX ON automation_runs (rule_id, match_key, at);

CREATE TABLE reminders (
  id         BIGSERIAL PRIMARY KEY,
  title      TEXT NOT NULL,
  due_at     TIMESTAMPTZ NOT NULL,
  site_id    INTEGER REFERENCES sites(id),
  user_id    INTEGER REFERENCES users(id),
  done       BOOLEAN NOT NULL DEFAULT false,
  source     TEXT NOT NULL DEFAULT 'ui',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- WhatsApp ----------
CREATE TABLE wa_auth (
  key        TEXT PRIMARY KEY,
  data       BYTEA NOT NULL,     -- AES-256-GCM encrypted
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE wa_contacts (
  jid        TEXT PRIMARY KEY,
  name       TEXT,
  phone      TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE wa_messages (
  id         BIGSERIAL PRIMARY KEY,
  to_jid     TEXT,
  to_name    TEXT,
  body       TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('queued','sent','failed','blocked_limit','not_connected')),
  error      TEXT,
  source     TEXT NOT NULL DEFAULT 'ui',
  rule_id    INTEGER,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON wa_messages (created_at);

-- ---------- AI ----------
CREATE TABLE ai_cache (
  hash       TEXT PRIMARY KEY,
  response   JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ai_usage (
  id         BIGSERIAL PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id    INTEGER,
  model      TEXT,
  kind       TEXT,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached     BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE doc_counters (
  key TEXT PRIMARY KEY,
  n   INTEGER NOT NULL DEFAULT 0
);
