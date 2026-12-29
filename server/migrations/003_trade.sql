-- Billing module: customers, sale / purchase documents, payment-in, cash & bank.
-- Money is stored exactly as computed by the server; documents are cancelled, never deleted.

CREATE TABLE customers (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  phone           TEXT,
  email           TEXT,
  gstin           TEXT,
  state_code      TEXT NOT NULL DEFAULT '05',
  address         TEXT,
  opening_balance NUMERIC(14,2) NOT NULL DEFAULT 0, -- + = customer owes us
  active          BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE vendors ADD COLUMN opening_balance NUMERIC(14,2) NOT NULL DEFAULT 0; -- + = we owe the vendor
ALTER TABLE materials ADD COLUMN sale_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (sale_price >= 0);

CREATE TABLE trade_docs (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('invoice','estimate','proforma','order','challan','credit_note','debit_note')),
  doc_no      TEXT NOT NULL UNIQUE,
  customer_id INTEGER REFERENCES customers(id),
  vendor_id   INTEGER REFERENCES vendors(id),
  site_id     INTEGER REFERENCES sites(id),
  stock_site_id INTEGER REFERENCES sites(id),      -- godown / site whose stock this document moves
  date        DATE NOT NULL,
  due_date    DATE,
  subtotal    NUMERIC(14,2) NOT NULL,             -- taxable value after discount
  discount    NUMERIC(14,2) NOT NULL DEFAULT 0,
  cgst        NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst        NUMERIC(14,2) NOT NULL DEFAULT 0,
  igst        NUMERIC(14,2) NOT NULL DEFAULT 0,
  round_off   NUMERIC(6,2) NOT NULL DEFAULT 0,
  total       NUMERIC(14,2) NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','converted','cancelled')),
  source_id   BIGINT REFERENCES trade_docs(id),   -- estimate / order / challan this invoice was made from
  against_id  BIGINT REFERENCES trade_docs(id),   -- invoice a credit note is against
  ref_no      TEXT,
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'debit_note') = (vendor_id IS NOT NULL)),
  CHECK (kind <> 'debit_note' OR customer_id IS NULL)
);
CREATE INDEX ON trade_docs (kind, date);
CREATE INDEX ON trade_docs (customer_id);

CREATE TABLE trade_doc_items (
  id           BIGSERIAL PRIMARY KEY,
  doc_id       BIGINT NOT NULL REFERENCES trade_docs(id) ON DELETE CASCADE,
  material_id  INTEGER REFERENCES materials(id),
  description  TEXT NOT NULL,
  hsn          TEXT,
  qty          NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  unit         TEXT,
  rate         NUMERIC(14,2) NOT NULL CHECK (rate >= 0),
  discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  gst_rate     NUMERIC(5,2) NOT NULL DEFAULT 0,
  amount       NUMERIC(14,2) NOT NULL,
  gst_amount   NUMERIC(14,2) NOT NULL DEFAULT 0
);
CREATE INDEX ON trade_doc_items (doc_id);

CREATE TABLE customer_receipts (
  id          BIGSERIAL PRIMARY KEY,
  customer_id INTEGER REFERENCES customers(id),   -- null only for a walk-in cash sale (doc_id set)
  doc_id      BIGINT REFERENCES trade_docs(id),
  date        DATE NOT NULL,
  amount      NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  mode        TEXT NOT NULL DEFAULT 'cash' CHECK (mode IN ('cash','bank','upi','cheque')),
  ref         TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (customer_id IS NOT NULL OR doc_id IS NOT NULL)
);
CREATE INDEX ON customer_receipts (doc_id);

ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check CHECK (kind IN ('grn','consume','transfer_out','transfer_in','adjust','opening','sale','sale_return','purchase_return'));

-- Money that is not a party payment: opening balances, adjustments, cash <-> bank.
CREATE TABLE cash_entries (
  id         BIGSERIAL PRIMARY KEY,
  date       DATE NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('add','reduce','deposit','withdraw')),
  account    TEXT NOT NULL DEFAULT 'cash' CHECK (account IN ('cash','bank')), -- used by add / reduce
  amount     NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  note       TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
