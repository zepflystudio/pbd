import express from 'express';
import { crudRouter, insertRow, updateRow } from '../lib/crud.js';
import { r, FIN } from '../lib/route.js';
import { z, zId, zDate, zOptText, zMoney, parse } from '../lib/validate.js';
import { tx, many, one, dbRoot } from '../db.js';
import { raBillTotals, gstSummary } from '../lib/calc/gst.js';
import { convertQty } from '../lib/calc/calculators.js';
import { add, sub, cmp, round } from '../lib/money.js';
import { assertSite } from '../middleware/auth.js';
import { assertEditable } from '../lib/guard.js';
import { audit } from '../lib/audit.js';
import { bad, notFound } from '../lib/errors.js';
import { nextNumber } from '../services/numbering.js';
import { raBillPdf } from '../services/pdf.js';
import { vendorDues, clientDues, contractorDues } from '../services/finance.js';
import { gstRows } from '../services/trade.js';
import { buildTallyExport } from '../services/tally.js';
import { config } from '../config.js';
import { today, isIsoDate } from '../lib/dates.js';

/** Billable qty per BOQ item: measured (linked to BOQ, up to date `to`) − already billed. */
export async function raPreview(db, siteId, to) {
  const boq = await db.many('SELECT * FROM boq_items WHERE site_id=$1 ORDER BY code', [siteId]);
  const meas = await db.many(`SELECT boq_item_id, unit, SUM(qty) q FROM measurements WHERE site_id=$1 AND date <= $2 AND boq_item_id IS NOT NULL GROUP BY boq_item_id, unit`, [siteId, to]);
  const billed = await db.many(`SELECT i.boq_item_id, SUM(i.qty) q FROM ra_bill_items i JOIN ra_bills r ON r.id=i.ra_bill_id WHERE r.status <> 'cancelled' AND r.site_id=$1 GROUP BY i.boq_item_id`, [siteId]);
  return boq.map((b) => {
    // Measured qty is converted into the BOQ unit (e.g. site naap in sqft → BOQ in sqm).
    const measured = add(...meas.filter((m) => m.boq_item_id === b.id).map((m) => convertQty(m.q, m.unit, b.unit) ?? 0));
    const prev = round(billed.find((x) => x.boq_item_id === b.id)?.q || 0, 3);
    return { boq_item_id: b.id, code: b.code, description: b.description, unit: b.unit, rate: b.rate, boq_qty: b.qty, measured_qty: round(measured, 3), prev_qty: prev, qty: Math.max(0, round(sub(measured, prev), 3)) };
  });
}

const raSchema = z.object({
  site_id: zId, date: zDate, period_from: z.string().refine(isIsoDate).optional().nullable(), period_to: z.string().refine(isIsoDate).optional().nullable(),
  retention_pct: z.coerce.number().min(0).max(20).optional().default(0), tds_pct: z.coerce.number().min(0).max(10).optional().default(0),
  items: z.array(z.object({ boq_item_id: zId, qty: z.coerce.number().min(0) })).optional(),
  note: zOptText(300),
});

const receiptsDef = {
  table: 'client_receipts', siteCol: 'site_id', dateCol: 'date',
  schema: z.object({ site_id: zId, ra_bill_id: z.union([zId, z.null()]).optional(), date: zDate, amount: zMoney(1e10, 1), mode: z.enum(['cash', 'bank', 'upi', 'cheque']).optional(), ref: zOptText(60) }),
  roles: { read: FIN, create: FIN, update: FIN, delete: FIN },
  list: { from: 'client_receipts t JOIN sites s ON s.id=t.site_id LEFT JOIN ra_bills b ON b.id=t.ra_bill_id', select: 't.*, s.name AS site_name, b.bill_no', filters: { site_id: 't.site_id', ra_bill_id: 't.ra_bill_id' }, order: 't.date DESC' },
  async beforeCreate(db, ctx, d) {
    if (d.ra_bill_id) {
      const b = await db.one('SELECT * FROM ra_bills WHERE id=$1', [d.ra_bill_id]);
      if (!b || b.site_id !== d.site_id) throw bad('Bill is site ka nahi hai');
      const rec = await db.one('SELECT COALESCE(SUM(amount),0) t FROM client_receipts WHERE ra_bill_id=$1', [b.id]);
      if (cmp(add(rec.t, d.amount), b.net_receivable) > 0) throw bad(`Bill ka baki sirf ₹${sub(b.net_receivable, rec.t)} hai`);
    }
  },
  afterCreate: (db, ctx, row) => refreshBillStatus(db, row.ra_bill_id),
  afterUpdate: (db, ctx, row, old) => Promise.all([refreshBillStatus(db, row.ra_bill_id), refreshBillStatus(db, old.ra_bill_id)]),
};
async function refreshBillStatus(db, billId) {
  if (!billId) return;
  const b = await db.one('SELECT * FROM ra_bills WHERE id=$1', [billId]);
  if (!b || b.status === 'cancelled') return;
  const rec = await db.one('SELECT COALESCE(SUM(amount),0) t FROM client_receipts WHERE ra_bill_id=$1', [billId]);
  const st = cmp(rec.t, b.net_receivable) >= 0 ? 'paid' : Number(rec.t) > 0 ? 'partly_paid' : 'raised';
  if (st !== b.status) await db.q('UPDATE ra_bills SET status=$2 WHERE id=$1', [billId, st]);
}

const vendorPaymentsDef = {
  table: 'vendor_payments', siteCol: null, dateCol: 'date',
  schema: z.object({ vendor_id: zId, site_id: z.union([zId, z.null()]).optional(), grn_id: z.union([zId, z.null()]).optional(), date: zDate, amount: zMoney(1e10, 1), mode: z.enum(['cash', 'bank', 'upi', 'cheque']).optional(), ref: zOptText(60) }),
  roles: { read: FIN, create: FIN, update: FIN, delete: FIN },
  list: { from: 'vendor_payments t JOIN vendors v ON v.id=t.vendor_id LEFT JOIN grns g ON g.id=t.grn_id', select: 't.*, v.name AS vendor_name, g.grn_no', filters: { vendor_id: 't.vendor_id' }, order: 't.date DESC' },
  afterCreate: (db, ctx, row) => refreshGrnStatus(db, row.grn_id),
};
async function refreshGrnStatus(db, grnId) {
  if (!grnId) return;
  const g = await db.one('SELECT total FROM grns WHERE id=$1', [grnId]);
  const p = await db.one('SELECT COALESCE(SUM(amount),0) t FROM vendor_payments WHERE grn_id=$1', [grnId]);
  await db.q('UPDATE grns SET payment_status=$2 WHERE id=$1', [grnId, cmp(p.t, g.total) >= 0 ? 'paid' : Number(p.t) > 0 ? 'partly_paid' : 'pending']);
}

export function billingRouter() {
  const router = express.Router();
  const R = r(router);
  router.use('/receipts', crudRouter(receiptsDef));
  router.use('/vendor-payments', crudRouter(vendorPaymentsDef));

  R.get('/ra', FIN, async (req, ctx) => {
    const p = []; let w = 'WHERE 1=1';
    if (req.query.site_id) { p.push(req.query.site_id); w += ` AND b.site_id=$1`; }
    return many(`SELECT b.*, s.name AS site_name, COALESCE((SELECT SUM(amount) FROM client_receipts c WHERE c.ra_bill_id=b.id),0) AS received FROM ra_bills b JOIN sites s ON s.id=b.site_id ${w} ORDER BY b.date DESC, b.id DESC`, p);
  });
  R.get('/ra/preview', FIN, async (req) => {
    const site = Number(req.query.site_id); const to = String(req.query.to || today());
    const s = await one('SELECT * FROM sites WHERE id=$1', [site]);
    if (!s) throw notFound('Site nahi mili');
    const items = (await raPreview(dbRoot, site, to)).filter((i) => i.qty > 0);
    const totals = raBillTotals({ items, gstRate: s.gst_rate, retentionPct: Number(req.query.retention_pct || 0), tdsPct: Number(req.query.tds_pct || 0), placeOfSupply: s.client_state_code || '05' });
    return { site: s, items, totals };
  });
  R.post('/ra', FIN, (req, ctx) => tx(async (db) => {
    const d = parse(raSchema, req.body);
    assertSite(ctx, d.site_id);
    await assertEditable(db, ctx, { site_id: d.site_id, dates: [d.date] });
    const site = await db.one('SELECT * FROM sites WHERE id=$1 FOR UPDATE', [d.site_id]);
    const preview = await raPreview(db, d.site_id, d.period_to || d.date);
    let items = preview.filter((i) => i.qty > 0);
    if (d.items) {
      items = d.items.filter((i) => i.qty > 0).map((i) => {
        const p = preview.find((x) => x.boq_item_id === i.boq_item_id);
        if (!p) throw bad(`BOQ item #${i.boq_item_id} is site ka nahi`);
        if (cmp(i.qty, p.qty) > 0) throw bad(`${p.code}: naapi gayi baki qty sirf ${p.qty} ${p.unit} hai`);
        return { ...p, qty: round(i.qty, 3) };
      });
    }
    if (!items.length) throw bad('Bill ke liye koi naya naapa hua kaam nahi hai');
    const t = raBillTotals({ items, gstRate: site.gst_rate, retentionPct: d.retention_pct, tdsPct: d.tds_pct, placeOfSupply: site.client_state_code || '05' });
    const seq = Number((await db.one('SELECT COALESCE(MAX(seq),0)+1 AS n FROM ra_bills WHERE site_id=$1', [d.site_id])).n);
    const bill = await insertRow(db, 'ra_bills', {
      site_id: d.site_id, bill_no: `${site.code}/RA-${String(seq).padStart(2, '0')}`, seq, date: d.date, period_from: d.period_from, period_to: d.period_to,
      gross: t.gross, gst_rate: t.gst_rate, cgst: t.cgst, sgst: t.sgst, igst: t.igst, total: t.total, retention_pct: t.retention_pct, retention: t.retention,
      tds_pct: t.tds_pct, tds: t.tds, net_receivable: t.net_receivable, status: 'raised', note: d.note, created_by: ctx.user.id,
    });
    for (const l of t.lines) await insertRow(db, 'ra_bill_items', { ra_bill_id: bill.id, boq_item_id: l.boq_item_id, description: `${l.code} ${l.description}`, unit: l.unit, prev_qty: l.prev_qty, qty: l.qty, rate: l.rate, amount: l.amount });
    await audit(db, ctx, { action: 'create', entity: 'ra_bills', entity_id: bill.id, site_id: bill.site_id, value: { ...bill, items: t.lines } });
    return { ...bill, items: t.lines };
  }));
  R.post('/ra/:id/cancel', ['owner'], (req, ctx) => tx(async (db) => {
    const b = await db.one('SELECT * FROM ra_bills WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!b) throw notFound();
    const rec = await db.one('SELECT COUNT(*) n FROM client_receipts WHERE ra_bill_id=$1', [b.id]);
    if (Number(rec.n) > 0) throw bad('Is bill par payment aa chuki hai — cancel nahi');
    const out = await updateRow(db, 'ra_bills', b.id, { status: 'cancelled' });
    await audit(db, ctx, { action: 'update', entity: 'ra_bills', entity_id: b.id, site_id: b.site_id, old: b, value: out });
    return out;
  }), { status200: true });
  R.get('/ra/:id/pdf', FIN, async (req, ctx, res) => {
    const bill = await one('SELECT * FROM ra_bills WHERE id=$1', [req.params.id]);
    if (!bill) throw notFound();
    raBillPdf(res, { bill, items: await many('SELECT * FROM ra_bill_items WHERE ra_bill_id=$1 ORDER BY id', [bill.id]), site: await one('SELECT * FROM sites WHERE id=$1', [bill.site_id]) });
  });

  // ---- Accounts ----
  R.get('/dues', FIN, async (req, ctx) => ({ vendors: await vendorDues(dbRoot), contractors: await contractorDues(dbRoot, null), clients: await clientDues(dbRoot, null) }));

  R.get('/gst', FIN, async (req) => {
    const from = String(req.query.from || today().slice(0, 8) + '01'), to = String(req.query.to || today());
    const { sales, purchases } = await gstRows(dbRoot, from, to);
    return { from, to, sales, purchases, summary: gstSummary({ sales, purchases }) };
  });

  /** Party ledger with running balance. party: vendor | contractor | client(site) | employee */
  R.get('/ledger', FIN, async (req) => {
    const type = String(req.query.party); const id = Number(req.query.id);
    let rows;
    if (type === 'customer') rows = await many(`SELECT NULL::date AS date, 'Opening balance' AS particulars, opening_balance AS debit, 0 AS credit, 0 AS o, 0 AS id FROM customers WHERE id=$1 AND opening_balance<>0
      UNION ALL SELECT date, CASE kind WHEN 'invoice' THEN 'Sale Invoice ' ELSE 'Credit Note ' END||doc_no, CASE kind WHEN 'invoice' THEN total ELSE 0 END, CASE kind WHEN 'invoice' THEN 0 ELSE total END, 1, id FROM trade_docs WHERE customer_id=$1 AND kind IN ('invoice','credit_note') AND status<>'cancelled'
      UNION ALL SELECT date, 'Payment-In '||mode||COALESCE(' '||ref,''), 0, amount, 2, id FROM customer_receipts WHERE customer_id=$1 ORDER BY date NULLS FIRST, o, id`, [id]);
    else if (type === 'vendor') rows = await many(`SELECT NULL::date AS date, 'Opening balance' AS particulars, 0 AS debit, opening_balance AS credit FROM vendors WHERE id=$1 AND opening_balance<>0 UNION ALL SELECT date, 'Debit Note '||doc_no, total, 0 FROM trade_docs WHERE vendor_id=$1 AND status<>'cancelled' UNION ALL SELECT date, 'Purchase '||grn_no||COALESCE(' / Bill '||bill_no,'') AS particulars, 0 AS debit, total AS credit FROM grns WHERE vendor_id=$1 UNION ALL SELECT date, 'Payment '||mode||COALESCE(' '||ref,''), amount, 0 FROM vendor_payments WHERE vendor_id=$1 ORDER BY 1 NULLS FIRST`, [id]);
    else if (type === 'contractor') rows = await many(`SELECT date, 'Bill '||bill_no AS particulars, 0 AS debit, net AS credit FROM contractor_bills WHERE contractor_id=$1 UNION ALL SELECT date, 'Payment '||mode, amount, 0 FROM contractor_payments WHERE contractor_id=$1 ORDER BY 1`, [id]);
    else if (type === 'client') rows = await many(`SELECT date, 'RA Bill '||bill_no AS particulars, net_receivable AS debit, 0 AS credit FROM ra_bills WHERE site_id=$1 AND status<>'cancelled' UNION ALL SELECT date, 'Receipt '||mode||COALESCE(' '||ref,''), 0, amount FROM client_receipts WHERE site_id=$1 ORDER BY 1`, [id]);
    else if (type === 'employee') rows = await many(`SELECT date, 'Dihadi '||status AS particulars, 0 AS debit, amount AS credit FROM attendance WHERE employee_id=$1 AND amount>0 UNION ALL SELECT date, kind, amount, 0 FROM advances WHERE employee_id=$1 UNION ALL SELECT date, 'Payment '||mode, amount, 0 FROM labour_payments WHERE employee_id=$1 ORDER BY 1`, [id]);
    else throw bad('party: customer/vendor/contractor/client/employee');
    let bal = 0;
    const out = rows.map((x) => { bal = ['client', 'customer'].includes(type) ? add(bal, sub(x.debit, x.credit)) : add(bal, sub(x.credit, x.debit)); return { ...x, balance: bal }; });
    return { party: type, id, rows: out, balance: bal, note: ['client', 'customer'].includes(type) ? 'Balance = client se lena baki' : 'Balance = dena baki' };
  });

  /** Tally XML: part=masters (import first) or part=vouchers. */
  R.get('/tally', FIN, async (req, ctx, res) => {
    const from = String(req.query.from || today().slice(0, 8) + '01'), to = String(req.query.to || today());
    if (!isIsoDate(from) || !isIsoDate(to)) throw bad('Date galat hai');
    const out = await buildTallyExport(dbRoot, { from, to, company: req.query.company || config.company.name });
    const part = req.query.part === 'masters' ? 'masters' : 'vouchers';
    await audit(dbRoot, ctx, { action: 'export', entity: 'tally', value: { from, to, part, vouchers: out.count } });
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tally_${part}_${from}_${to}.xml"`);
    res.send(part === 'masters' ? out.mastersXml : out.vouchersXml);
  });
  return router;
}
