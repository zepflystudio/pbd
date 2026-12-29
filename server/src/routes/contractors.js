import express from 'express';
import { crudRouter, insertRow, deleteEntity } from '../lib/crud.js';
import { r, ALL, FIN } from '../lib/route.js';
import { z, zId, zDate, zPhone, zOptText, zMoney, parse } from '../lib/validate.js';
import { tx, many, one, dbRoot } from '../db.js';
import { add, sub, cmp } from '../lib/money.js';
import { assertSite } from '../middleware/auth.js';
import { assertEditable } from '../lib/guard.js';
import { audit } from '../lib/audit.js';
import { bad, notFound } from '../lib/errors.js';
import { nextNumber } from '../services/numbering.js';
import { contractorDues } from '../services/finance.js';
import { isValidGstin } from '../lib/calc/gst.js';

const contractorsDef = {
  table: 'contractors', createdBy: false,
  schema: z.object({ name: z.string().trim().min(2).max(80), phone: zPhone, trade: zOptText(40), gstin: zOptText(15).refine((g) => !g || isValidGstin(g), 'GSTIN galat hai'), active: z.boolean().optional() }),
  roles: { read: ALL, create: ['owner', 'accountant', 'manager'], update: FIN, delete: ['owner'] },
  list: { search: ['t.name', 't.trade'], order: 't.active DESC, t.name' },
};

const paymentsDef = {
  table: 'contractor_payments', siteCol: 'site_id', dateCol: 'date',
  schema: z.object({ contractor_id: zId, site_id: zId, date: zDate, amount: zMoney(1e8, 1), mode: z.enum(['cash', 'bank', 'upi', 'cheque']).optional(), note: zOptText(300) }),
  roles: { read: ['owner', 'accountant', 'manager'], create: FIN, update: FIN, delete: FIN },
  list: { from: 'contractor_payments t JOIN contractors c ON c.id=t.contractor_id', select: 't.*, c.name AS contractor_name', filters: { contractor_id: 't.contractor_id', site_id: 't.site_id' }, order: 't.date DESC' },
};

const billSchema = z.object({
  contractor_id: zId, site_id: zId, date: zDate,
  measurement_ids: z.array(zId).min(1, 'Kam se kam ek naap chunein'),
  deduction: zMoney(1e8).optional().default(0), note: zOptText(300),
});

export function contractorsRouter() {
  const router = express.Router();
  const R = r(router);
  router.use('/payments', crudRouter(paymentsDef));

  R.get('/dues', ['owner', 'accountant', 'manager'], (req, ctx) => contractorDues(dbRoot, ctx.sites));

  R.get('/bills', ['owner', 'accountant', 'manager'], async (req, ctx) => {
    const p = []; let w = 'WHERE 1=1';
    if (ctx.sites !== null) { p.push(ctx.sites); w += ` AND b.site_id = ANY($${p.length}::int[])`; }
    if (req.query.contractor_id) { p.push(req.query.contractor_id); w += ` AND b.contractor_id=$${p.length}`; }
    return many(`SELECT b.*, c.name AS contractor_name, s.name AS site_name FROM contractor_bills b JOIN contractors c ON c.id=b.contractor_id JOIN sites s ON s.id=b.site_id ${w} ORDER BY b.date DESC`, p);
  });

  /** Rate-based bill from measurement-book entries not yet billed. gross = Σ (qty × rate) stored per entry. */
  R.post('/bills', FIN, (req, ctx) => tx(async (db) => {
    const d = parse(billSchema, req.body);
    assertSite(ctx, d.site_id);
    await assertEditable(db, ctx, { site_id: d.site_id, dates: [d.date] });
    const ms = await db.many(`SELECT * FROM measurements WHERE id = ANY($1::bigint[]) FOR UPDATE`, [d.measurement_ids]);
    if (ms.length !== d.measurement_ids.length) throw bad('Kuch naap nahi mile');
    for (const m of ms) {
      if (m.contractor_id !== d.contractor_id || m.site_id !== d.site_id) throw bad(`Naap #${m.id} is thekedar/site ka nahi hai`);
      if (m.contractor_bill_id) throw bad(`Naap #${m.id} ka bill pehle ban chuka hai`);
    }
    const gross = add(...ms.map((m) => m.amount));
    if (cmp(d.deduction, gross) > 0) throw bad('Katauti bill se zyada nahi ho sakti');
    const bill = await insertRow(db, 'contractor_bills', {
      contractor_id: d.contractor_id, site_id: d.site_id, bill_no: await nextNumber(db, 'PCB', d.date), date: d.date,
      gross, deduction: d.deduction, net: sub(gross, d.deduction), note: d.note, created_by: ctx.user.id,
    });
    await db.q('UPDATE measurements SET contractor_bill_id=$1 WHERE id = ANY($2::bigint[])', [bill.id, d.measurement_ids]);
    await audit(db, ctx, { action: 'create', entity: 'contractor_bills', entity_id: bill.id, site_id: bill.site_id, value: { ...bill, measurement_ids: d.measurement_ids } });
    return bill;
  }));

  R.delete('/bills/:id', FIN, (req, ctx) => tx(async (db) => {
    const b = await db.one('SELECT * FROM contractor_bills WHERE id=$1', [req.params.id]);
    if (!b) throw notFound();
    await db.q('UPDATE measurements SET contractor_bill_id=NULL WHERE contractor_bill_id=$1', [b.id]);
    return deleteEntity(db, ctx, { table: 'contractor_bills', siteCol: 'site_id', dateCol: 'date' }, b.id);
  }));

  /** Statement: measurement book + bills + payments + running balance. */
  R.get('/:id/statement', ['owner', 'accountant', 'manager'], async (req, ctx) => {
    const c = await one('SELECT * FROM contractors WHERE id=$1', [req.params.id]);
    if (!c) throw notFound();
    const p = [c.id]; let w = '';
    if (ctx.sites !== null) { p.push(ctx.sites); w = ` AND site_id = ANY($2::int[])`; }
    const mb = await many(`SELECT * FROM measurements WHERE contractor_id=$1 ${w} ORDER BY date, id`, p);
    const bills = await many(`SELECT * FROM contractor_bills WHERE contractor_id=$1 ${w} ORDER BY date, id`, p);
    const pays = await many(`SELECT * FROM contractor_payments WHERE contractor_id=$1 ${w} ORDER BY date, id`, p);
    const entries = [...bills.map((b) => ({ date: b.date, type: 'bill', ref: b.bill_no, debit: 0, credit: b.net })), ...pays.map((x) => ({ date: x.date, type: 'payment', ref: x.mode, debit: x.amount, credit: 0 }))]
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.type === 'bill' ? -1 : 1));
    let bal = 0;
    for (const e of entries) { bal = add(bal, sub(e.credit, e.debit)); e.balance = bal; }
    return { contractor: c, measurement_book: mb, ledger: entries, balance: bal, unbilled: add(...mb.filter((m) => !m.contractor_bill_id).map((m) => m.amount)) };
  });

  router.use('/', crudRouter(contractorsDef));
  return router;
}
