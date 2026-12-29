// Billing module API (owner + accountant): parties, sale / purchase documents, payment-in, cash & bank, home summary.
import express from 'express';
import { crudRouter, insertRow } from '../lib/crud.js';
import { r, FIN, OWNER } from '../lib/route.js';
import { z, zPhone, zDate, zOptText, zMoney, parse } from '../lib/validate.js';
import { tx, many, one, dbRoot } from '../db.js';
import { isValidGstin } from '../lib/calc/gst.js';
import { KINDS, docSchema, computeDoc, createDoc, convertDoc, cancelDoc, addReceipt, parties, cashBalances, cashBook } from '../services/trade.js';
import { tradeDocPdf } from '../services/pdf.js';
import { assertEditable } from '../lib/guard.js';
import { audit } from '../lib/audit.js';
import { bad, notFound } from '../lib/errors.js';
import { add } from '../lib/money.js';
import { today, addDays, isIsoDate } from '../lib/dates.js';

const customersDef = {
  table: 'customers', createdBy: false,
  schema: z.object({
    name: z.string().trim().min(2, 'Naam likhein').max(100), phone: zPhone, email: zOptText(100), gstin: zOptText(15).refine((g) => !g || isValidGstin(g), 'GSTIN galat hai'),
    state_code: z.string().regex(/^\d{2}$/).optional(), address: zOptText(300), opening_balance: zMoney(1e10, -1e10).optional(), active: z.boolean().optional(),
  }),
  roles: { read: FIN, create: FIN, update: FIN, delete: OWNER },
  list: { search: ['t.name', 't.phone', 't.gstin'], order: 't.name' },
  async beforeCreate(db, ctx, d) { if (d.gstin) d.state_code = d.gstin.slice(0, 2); },
  async beforeUpdate(db, ctx, d) { if (d.gstin) d.state_code = d.gstin.slice(0, 2); },
};

const range = (q) => {
  const from = String(q.from || today().slice(0, 8) + '01'), to = String(q.to || today());
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) throw bad('Date range galat hai');
  return { from, to };
};
const DOC_SELECT = `d.*, COALESCE(c.name, v.name, 'Cash Sale') AS party, COALESCE(c.phone, v.phone) AS phone, s.name AS site_name, a.doc_no AS against_no,
  COALESCE((SELECT SUM(amount) FROM customer_receipts WHERE doc_id=d.id),0) AS received,
  COALESCE((SELECT SUM(total) FROM trade_docs x WHERE x.against_id=d.id AND x.status<>'cancelled'),0) AS returned`;
const DOC_FROM = `trade_docs d LEFT JOIN customers c ON c.id=d.customer_id LEFT JOIN vendors v ON v.id=d.vendor_id LEFT JOIN sites s ON s.id=d.site_id LEFT JOIN trade_docs a ON a.id=d.against_id`;
/** unpaid / partial / paid is always derived, never stored. */
const withDue = (d) => {
  if (d.kind !== 'invoice' || d.status === 'cancelled') return { ...d, due: 0 };
  const due = Math.max(0, add(d.total, -d.received, -d.returned));
  return { ...d, due, pay_status: due <= 0 ? 'paid' : due < Number(d.total) ? 'partial' : 'unpaid' };
};
async function fullDoc(id) {
  const d = await one(`SELECT ${DOC_SELECT} FROM ${DOC_FROM} WHERE d.id=$1`, [id]);
  if (!d) throw notFound();
  return { ...withDue(d), items: await many('SELECT * FROM trade_doc_items WHERE doc_id=$1 ORDER BY id', [id]) };
}

export function tradeRouter() {
  const router = express.Router();
  const R = r(router);
  router.use('/customers', crudRouter(customersDef));
  R.get('/parties', FIN, () => parties(dbRoot));

  R.get('/docs', FIN, async (req) => {
    const p = []; let w = 'WHERE 1=1';
    const f = (sql, v) => { p.push(v); w += ` AND ${sql.replace('?', `$${p.length}`)}`; };
    if (req.query.kind) { if (!KINDS[req.query.kind]) throw bad('kind galat hai'); f('d.kind=?', req.query.kind); }
    if (req.query.customer_id) f('d.customer_id=?', Number(req.query.customer_id));
    if (req.query.from || req.query.to) { const x = range(req.query); f('d.date>=?', x.from); f('d.date<=?', x.to); }
    return (await many(`SELECT ${DOC_SELECT} FROM ${DOC_FROM} ${w} ORDER BY d.date DESC, d.id DESC LIMIT 2000`, p)).map(withDue);
  });
  R.post('/docs/preview', FIN, async (req) => computeDoc(dbRoot, parse(docSchema, req.body)), { status200: true });
  R.post('/docs', FIN, (req, ctx) => tx((db) => createDoc(db, ctx, req.body)));
  R.get('/docs/:id', FIN, (req) => fullDoc(req.params.id));
  R.post('/docs/:id/convert', FIN, (req, ctx) => tx((db) => convertDoc(db, ctx, req.params.id)));
  R.post('/docs/:id/cancel', OWNER, (req, ctx) => tx((db) => cancelDoc(db, ctx, req.params.id)), { status200: true });
  R.get('/docs/:id/pdf', FIN, async (req, ctx, res) => {
    const doc = await fullDoc(req.params.id);
    const party = doc.vendor_id ? await one('SELECT * FROM vendors WHERE id=$1', [doc.vendor_id]) : doc.customer_id ? await one('SELECT * FROM customers WHERE id=$1', [doc.customer_id]) : null;
    tradeDocPdf(res, { doc, party, title: KINDS[doc.kind].title });
  });

  R.get('/receipts', FIN, async (req) => { const x = range(req.query); return many(`SELECT t.*, COALESCE(c.name,'Cash Sale') AS party, d.doc_no FROM customer_receipts t LEFT JOIN customers c ON c.id=t.customer_id LEFT JOIN trade_docs d ON d.id=t.doc_id WHERE t.date BETWEEN $1 AND $2 ORDER BY t.date DESC, t.id DESC`, [x.from, x.to]); });
  R.post('/receipts', FIN, (req, ctx) => tx((db) => addReceipt(db, ctx, req.body)));
  R.delete('/receipts/:id', OWNER, (req, ctx) => tx(async (db) => {
    const x = await db.one('SELECT * FROM customer_receipts WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!x) throw notFound();
    if (!x.customer_id) throw bad('Cash sale ki payment alag se nahi hatti');
    await assertEditable(db, ctx, { site_id: null, dates: [x.date] });
    await db.q('DELETE FROM customer_receipts WHERE id=$1', [x.id]);
    await audit(db, ctx, { action: 'delete', entity: 'customer_receipts', entity_id: x.id, old: x });
    return { ok: true };
  }));

  R.get('/cash', FIN, async (req) => ({ ...(await cashBook(dbRoot, { account: req.query.account === 'bank' ? 'bank' : 'cash', ...range(req.query) })), balances: await cashBalances(dbRoot) }));
  R.post('/cash', FIN, (req, ctx) => tx(async (db) => {
    const d = parse(z.object({ date: zDate, kind: z.enum(['add', 'reduce', 'deposit', 'withdraw']), account: z.enum(['cash', 'bank']).optional(), amount: zMoney(1e10, 1), note: zOptText(200) }), req.body);
    await assertEditable(db, ctx, { site_id: null, dates: [d.date] });
    const row = await insertRow(db, 'cash_entries', { ...d, created_by: ctx.user.id });
    await audit(db, ctx, { action: 'create', entity: 'cash_entries', entity_id: row.id, value: row });
    return row;
  }));
  R.delete('/cash/:id', OWNER, (req, ctx) => tx(async (db) => {
    const x = await db.one('SELECT * FROM cash_entries WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!x) throw notFound();
    await assertEditable(db, ctx, { site_id: null, dates: [x.date] });
    await db.q('DELETE FROM cash_entries WHERE id=$1', [x.id]);
    await audit(db, ctx, { action: 'delete', entity: 'cash_entries', entity_id: x.id, old: x });
    return { ok: true };
  }));

  /** Stock per item over all sites, valued at last purchase rate. */
  R.get('/items', FIN, () => many(`SELECT m.*, COALESCE(s.q,0) AS stock, ROUND(COALESCE(s.q,0)*m.last_rate,2) AS stock_value FROM materials m LEFT JOIN (SELECT material_id, SUM(qty) q FROM stock_moves GROUP BY 1) s ON s.material_id=m.id ORDER BY m.name`));
  R.get('/items/:id/moves', FIN, (req) => many(`SELECT s.id, s.date, s.kind, s.qty, s.rate, s.note, si.name AS site_name FROM stock_moves s JOIN sites si ON si.id=s.site_id WHERE s.material_id=$1 ORDER BY s.date DESC, s.id DESC LIMIT 500`, [req.params.id]));

  R.get('/summary', FIN, async () => {
    const t = today(), m0 = t.slice(0, 8) + '01', from = addDays(t, -29);
    const [ps, cash, sale, purchase, expense, stock, days, recent] = await Promise.all([
      parties(dbRoot), cashBalances(dbRoot),
      one(`SELECT COALESCE((SELECT SUM(CASE kind WHEN 'invoice' THEN total ELSE -total END) FROM trade_docs WHERE kind IN ('invoice','credit_note') AND status<>'cancelled' AND date BETWEEN $1 AND $2),0) + COALESCE((SELECT SUM(total) FROM ra_bills WHERE status<>'cancelled' AND date BETWEEN $1 AND $2),0) AS v`, [m0, t]),
      one(`SELECT COALESCE((SELECT SUM(total) FROM grns WHERE date BETWEEN $1 AND $2),0) - COALESCE((SELECT SUM(total) FROM trade_docs WHERE kind='debit_note' AND status<>'cancelled' AND date BETWEEN $1 AND $2),0) AS v`, [m0, t]),
      one('SELECT COALESCE(SUM(amount),0) AS v FROM expenses WHERE date BETWEEN $1 AND $2', [m0, t]),
      one(`SELECT COALESCE(SUM(s.qty*m.last_rate),0) AS v FROM stock_moves s JOIN materials m ON m.id=s.material_id`),
      many(`SELECT to_char(g,'YYYY-MM-DD') AS date, COALESCE((SELECT SUM(CASE kind WHEN 'invoice' THEN total ELSE -total END) FROM trade_docs WHERE kind IN ('invoice','credit_note') AND status<>'cancelled' AND date=g::date),0) + COALESCE((SELECT SUM(total) FROM ra_bills WHERE status<>'cancelled' AND date=g::date),0) AS sale FROM generate_series($1::date,$2::date,'1 day') g ORDER BY g`, [from, t]),
      many(`SELECT * FROM (
        SELECT d.date, d.created_at, d.kind AS type, d.doc_no AS ref, COALESCE(c.name, v.name, 'Cash Sale') AS party, d.total AS amount FROM trade_docs d LEFT JOIN customers c ON c.id=d.customer_id LEFT JOIN vendors v ON v.id=d.vendor_id WHERE d.status<>'cancelled'
        UNION ALL SELECT b.date, b.created_at, 'ra_bill', b.bill_no, COALESCE(s.client_name,s.name), b.total FROM ra_bills b JOIN sites s ON s.id=b.site_id WHERE b.status<>'cancelled'
        UNION ALL SELECT g.date, g.created_at, 'purchase', COALESCE(g.bill_no,g.grn_no), COALESCE(v.name,'Cash'), g.total FROM grns g LEFT JOIN vendors v ON v.id=g.vendor_id
        UNION ALL SELECT x.date, x.created_at, 'payment_in', x.ref, COALESCE(c.name,'Cash Sale'), x.amount FROM customer_receipts x LEFT JOIN customers c ON c.id=x.customer_id
        UNION ALL SELECT x.date, x.created_at, 'payment_out', x.ref, v.name, x.amount FROM vendor_payments x JOIN vendors v ON v.id=x.vendor_id
        UNION ALL SELECT x.date, x.created_at, 'expense', NULL, COALESCE(x.paid_to, x.description, x.category), x.amount FROM expenses x) t ORDER BY date DESC, created_at DESC LIMIT 10`),
    ]);
    const pos = ps.filter((p) => p.balance > 0), neg = ps.filter((p) => p.balance < 0);
    return {
      receive: add(...pos.map((p) => p.balance)), receive_parties: pos.length, give: add(...neg.map((p) => -p.balance)), give_parties: neg.length,
      cash: cash.cash, bank: cash.bank, sale_month: Number(sale.v), purchase_month: Number(purchase.v), expense_month: Number(expense.v), stock_value: Number(stock.v), days, recent,
    };
  });
  return router;
}
