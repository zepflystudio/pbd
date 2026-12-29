// Billing module: documents, GST, balances, stock, cash book, permissions, Tally, backup.
import { describe, it, expect, beforeAll } from 'vitest';
import { login, site, one, many } from './helpers.js';
import { today, addDays } from '../src/lib/dates.js';
import { docTotals, amountInWords } from '../src/lib/calc/trade.js';
import { runBackup, restoreBackup, backupPath } from '../src/services/backup.js';

const T = today();
let owner, acc, cust, up, wh, cement, vendor;
const line = (x = {}) => ({ description: 'Plaster work', qty: 10, rate: 100, gst_rate: 18, ...x });
const mk = (b, who = owner) => who.post('/api/trade/docs').send({ kind: 'invoice', customer_id: cust.id, date: T, items: [line()], ...b });
const bal = async (type, id) => (await owner.get('/api/trade/parties')).body.find((p) => p.type === type && p.id === id).balance;
const stock = async () => Number((await one('SELECT COALESCE(SUM(qty),0) q FROM stock_moves WHERE site_id=$1 AND material_id=$2', [wh.id, cement.id])).q);

beforeAll(async () => {
  owner = await login('owner'); acc = await login('accountant');
  cust = (await owner.post('/api/trade/customers').send({ name: 'Test Traders', phone: '9876543210', opening_balance: 500 })).body;
  up = (await owner.post('/api/trade/customers').send({ name: 'UP Party', state_code: '09' })).body;
  wh = await site('WH-TPV'); cement = await one(`SELECT * FROM materials WHERE name LIKE 'Cement%'`); vendor = await one('SELECT * FROM vendors ORDER BY id LIMIT 1');
});

describe('calculation', () => {
  it('discount before GST, round off to rupee', () => {
    const t = docTotals([{ qty: 3, rate: 99.99, discount_pct: 10, gst_rate: 18 }]);
    expect(t).toMatchObject({ subtotal: 269.97, discount: 30, cgst: 24.3, sgst: 24.3, igst: 0, total: 319, round_off: 0.43 });
    expect(docTotals([{ qty: 3, rate: 99.99, gst_rate: 18 }], { roundOff: false }).round_off).toBe(0);
  });
  it('amount in words, Indian system', () => {
    expect(amountInWords(12345678.5)).toBe('One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Rupees and Fifty Paise only');
    expect(amountInWords(100000)).toBe('One Lakh Rupees only');
  });
});

describe('sale invoice and payment-in', () => {
  it('part payment → partial → paid; over-payment refused; balance and ledger agree', async () => {
    const before = await bal('customer', cust.id);
    const r = await mk({ received: 180, mode: 'upi' });
    expect(r.status).toBe(201); expect(r.body.total).toBe(1180); expect(r.body.doc_no).toMatch(/^INV\//);
    let d = (await owner.get(`/api/trade/docs/${r.body.id}`)).body;
    expect(d).toMatchObject({ received: 180, due: 1000, pay_status: 'partial' });
    expect(await bal('customer', cust.id)).toBe(before + 1000);
    expect((await acc.post('/api/trade/receipts').send({ customer_id: cust.id, doc_id: d.id, date: T, amount: 1000.01 })).status).toBe(400);
    expect((await acc.post('/api/trade/receipts').send({ customer_id: cust.id, doc_id: d.id, date: T, amount: 1000 })).status).toBe(201);
    d = (await owner.get(`/api/trade/docs/${d.id}`)).body;
    expect(d).toMatchObject({ due: 0, pay_status: 'paid' });
    expect(await bal('customer', cust.id)).toBe(before);
    const l = (await owner.get(`/api/billing/ledger?party=customer&id=${cust.id}`)).body;
    expect(l.balance).toBe(before); expect(l.rows[0].particulars).toBe('Opening balance');
    expect((await owner.post(`/api/trade/docs/${d.id}/cancel`)).status).toBe(400); // has payments
  });
  it('other state → IGST; walk-in needs full cash; bad input refused', async () => {
    expect((await mk({ customer_id: up.id })).body).toMatchObject({ cgst: 0, sgst: 0, igst: 180 });
    expect((await mk({ customer_id: null })).status).toBe(400);
    expect((await mk({ customer_id: null, received: 1180 })).status).toBe(201);
    expect((await mk({ received: 5000 })).status).toBe(400);
    expect((await mk({ items: [] })).status).toBe(400);
    expect((await mk({ items: [line({ qty: 0 })] })).status).toBe(400);
    expect((await mk({ date: addDays(T, 1) })).status).toBe(400);
    expect((await mk({ date: addDays(T, -2) })).body.code).toBe('OWNER_PASSWORD_REQUIRED');
    expect((await mk({ customer_id: 999999 })).status).toBe(400);
  });
  it('only owner / accountant; only owner cancels', async () => {
    for (const u of ['manager', 'munshi1']) {
      const a = await login(u);
      for (const p of ['docs', 'parties', 'cash', 'summary', 'customers', 'receipts', 'items']) expect((await a.get(`/api/trade/${p}`)).status).toBe(403);
      expect((await mk({}, a)).status).toBe(403);
    }
    const d = (await mk({}, acc)).body;
    expect((await acc.post(`/api/trade/docs/${d.id}/cancel`)).status).toBe(403);
    const b = await bal('customer', cust.id);
    expect((await owner.post(`/api/trade/docs/${d.id}/cancel`)).status).toBe(200);
    expect(await bal('customer', cust.id)).toBe(b - 1180);
  });
});

describe('other documents', () => {
  it('estimate has no money effect and converts once', async () => {
    const b = await bal('customer', cust.id);
    for (const kind of ['estimate', 'proforma', 'order', 'challan']) {
      const e = (await mk({ kind })).body;
      expect(await bal('customer', cust.id)).toBe(b);
      const inv = await owner.post(`/api/trade/docs/${e.id}/convert`);
      expect(inv.status).toBe(201); expect(inv.body).toMatchObject({ kind: 'invoice', total: 1180, source_id: e.id });
      expect((await owner.post(`/api/trade/docs/${e.id}/convert`)).status).toBe(400);
      expect((await owner.post(`/api/trade/docs/${inv.body.id}/cancel`)).status).toBe(200);
      expect((await owner.get(`/api/trade/docs/${e.id}`)).body.status).toBe('open');
    }
    expect((await mk({ kind: 'estimate', received: 10 })).status).toBe(400);
  });
  it('credit note reduces invoice due, never beyond the invoice', async () => {
    const inv = (await mk({})).body, b = await bal('customer', cust.id);
    expect((await mk({ kind: 'credit_note', against_id: inv.id, items: [line({ qty: 4 })] })).status).toBe(201);
    expect((await owner.get(`/api/trade/docs/${inv.id}`)).body.due).toBe(708);
    expect(await bal('customer', cust.id)).toBe(b - 472);
    expect((await mk({ kind: 'credit_note', against_id: inv.id, items: [line({ qty: 7 })] })).status).toBe(400);
  });
  it('debit note reduces what we owe the vendor', async () => {
    const b = await bal('vendor', vendor.id);
    const r = await mk({ kind: 'debit_note', customer_id: null, vendor_id: vendor.id });
    expect(r.status).toBe(201);
    expect(await bal('vendor', vendor.id)).toBe(b + 1180);
    expect((await owner.get(`/api/billing/ledger?party=vendor&id=${vendor.id}`)).body.balance).toBe(-(b + 1180));
    expect((await mk({ kind: 'debit_note', customer_id: null })).status).toBe(400);
  });
  it('stock: sale out, return in, cancel restores, no overdraw', async () => {
    const s = await stock(), it1 = (q) => [line({ material_id: cement.id, description: cement.name, qty: q })];
    const inv = (await mk({ stock_site_id: wh.id, items: it1(5) })).body;
    expect(await stock()).toBe(s - 5);
    await mk({ kind: 'credit_note', stock_site_id: wh.id, items: it1(2) });
    expect(await stock()).toBe(s - 3);
    expect((await owner.post(`/api/trade/docs/${inv.id}/cancel`)).status).toBe(200);
    expect(await stock()).toBe(s + 2);
    expect((await mk({ stock_site_id: wh.id, items: it1(999999) })).status).toBe(400);
    expect(await stock()).toBe(s + 2);
  });
  it('PDFs of every kind', async () => {
    for (const d of await many('SELECT DISTINCT ON (kind) id FROM trade_docs')) {
      const r = await owner.get(`/api/trade/docs/${d.id}/pdf`);
      expect(r.status).toBe(200); expect(r.headers['content-type']).toContain('pdf');
    }
  });
});

describe('cash & bank', () => {
  it('cash→bank transfer keeps the total; running balance equals balance', async () => {
    const a = (await owner.get('/api/trade/cash')).body.balances;
    expect((await owner.post('/api/trade/cash').send({ date: T, kind: 'add', account: 'cash', amount: 10000 })).status).toBe(201);
    const dep = await owner.post('/api/trade/cash').send({ date: T, kind: 'deposit', amount: 4000 });
    const c = (await owner.get('/api/trade/cash?from=2000-01-01')).body, b = (await owner.get('/api/trade/cash?account=bank&from=2000-01-01')).body;
    expect(c.balances).toEqual({ cash: a.cash + 6000, bank: a.bank + 4000 });
    expect(c.closing).toBe(c.balances.cash); expect(b.closing).toBe(b.balances.bank);
    expect((await owner.delete(`/api/trade/cash/${dep.body.id}`)).status).toBe(200);
  });
});

describe('integrations', () => {
  it('GST page = GST report; includes invoices and notes', async () => {
    const g = (await owner.get(`/api/billing/gst?from=${T}&to=${T}`)).body;
    expect(g.sales.some((x) => x.doc === 'Invoice')).toBe(true);
    expect(g.sales.some((x) => x.doc === 'Credit Note' && x.total < 0)).toBe(true);
    expect(g.purchases.some((x) => x.doc === 'Debit Note' && x.total < 0)).toBe(true);
    const r = (await owner.get(`/api/reports/gst?period=custom&from=${T}&to=${T}`)).body;
    expect(r.rows.at(-1).total).toBe(g.summary.net_payable);
  });
  it('Tally vouchers balance (throws otherwise) and carry the invoices', async () => {
    await mk({ items: [line({ rate: 99.99, qty: 3 })] });
    await mk({ items: [line({ rate: 99.99, qty: 1 })] });
    const v = await owner.get(`/api/billing/tally?part=vouchers&from=${T}&to=${T}`);
    expect(v.status).toBe(200);
    for (const x of ['Credit Note', 'Debit Note', 'Round Off', 'INV/']) expect(v.text ?? v.body.toString()).toContain(x);
  });
  it('new reports export', async () => {
    for (const n of ['sale', 'party_balance', 'cash_book', 'bank_book', 'day_book', 'profit_loss']) for (const f of ['json', 'csv', 'xlsx', 'pdf']) {
      expect((await owner.get(`/api/reports/${n}?period=monthly&format=${f}`)).status, `${n} ${f}`).toBe(200);
    }
  });
  it('home summary matches party list', async () => {
    const s = (await owner.get('/api/trade/summary')).body, p = (await owner.get('/api/trade/parties')).body;
    expect(s.receive).toBeCloseTo(p.filter((x) => x.balance > 0).reduce((a, x) => a + x.balance, 0), 2);
    expect(s.days.length).toBe(30); expect(s.recent.length).toBe(10);
  });
  it('backup → restore keeps billing data', async () => {
    const before = await one('SELECT COUNT(*)::int n, SUM(total) t FROM trade_docs');
    const b = await runBackup({ reason: 'test' });
    await one(`INSERT INTO customers(name) VALUES ('after backup') RETURNING id`);
    await restoreBackup(backupPath(b.file));
    expect(await one('SELECT COUNT(*)::int n, SUM(total) t FROM trade_docs')).toEqual(before);
    expect(await one(`SELECT 1 FROM customers WHERE name='after backup'`)).toBeNull();
  });
});
