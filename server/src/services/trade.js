// Billing module: sale / purchase documents, payment-in, party balances, cash book.
import { insertRow, updateRow } from '../lib/crud.js';
import { z, zId, zDate, zPlanDate, zOptText, zMoney, parse } from '../lib/validate.js';
import { docTotals } from '../lib/calc/trade.js';
import { COMPANY_STATE_CODE, GST_RATES } from '../lib/calc/gst.js';
import { add, sub, cmp } from '../lib/money.js';
import { bad, notFound } from '../lib/errors.js';
import { assertEditable } from '../lib/guard.js';
import { audit } from '../lib/audit.js';
import { nextNumber } from './numbering.js';
import { today } from '../lib/dates.js';
import { move } from './stock.js';
import { vendorDues, contractorDues } from './finance.js';

export const KINDS = {
  invoice: { prefix: 'INV', title: 'TAX INVOICE' },
  estimate: { prefix: 'EST', title: 'ESTIMATE / QUOTATION', convertible: true },
  proforma: { prefix: 'PI', title: 'PROFORMA INVOICE', convertible: true },
  order: { prefix: 'SO', title: 'SALE ORDER', convertible: true },
  challan: { prefix: 'DC', title: 'DELIVERY CHALLAN', convertible: true },
  credit_note: { prefix: 'CN', title: 'CREDIT NOTE (SALE RETURN)' },
  debit_note: { prefix: 'DN', title: 'DEBIT NOTE (PURCHASE RETURN)' },
};
export const MODES = ['cash', 'bank', 'upi', 'cheque'];
const zOpt = z.union([zId, z.null()]).optional();

const itemSchema = z.object({
  material_id: zOpt, description: z.string().trim().min(1, 'Item ka naam likhein').max(200), hsn: zOptText(10),
  qty: z.coerce.number().gt(0, 'Qty 0 se zyada').max(1e7), unit: zOptText(15), rate: zMoney(1e8),
  discount_pct: z.coerce.number().min(0).max(100).optional().default(0),
  gst_rate: z.coerce.number().refine((v) => GST_RATES.includes(v), 'GST 0/5/12/18/28').optional().default(0),
});
export const docSchema = z.object({
  kind: z.enum(Object.keys(KINDS)), customer_id: zOpt, vendor_id: zOpt, site_id: zOpt, stock_site_id: zOpt, date: zDate,
  due_date: z.union([zPlanDate, z.null()]).optional(), items: z.array(itemSchema).min(1, 'Kam se kam ek item').max(200),
  round_off: z.boolean().optional().default(true), against_id: zOpt, ref_no: zOptText(40), note: zOptText(500),
  received: zMoney(1e10).optional().default(0), mode: z.enum(MODES).optional().default('cash'), ref: zOptText(60),
});

const stateOf = (p) => p?.state_code || p?.gstin?.slice(0, 2) || COMPANY_STATE_CODE;
/** Sales: company supplies → customer's state. Purchase return: vendor supplied → company's state. */
export async function computeDoc(db, d) {
  if (d.kind === 'debit_note') {
    if (!d.vendor_id) throw bad('Supplier chunein', { field: 'vendor_id' });
    const v = await db.one('SELECT * FROM vendors WHERE id=$1', [d.vendor_id]);
    if (!v) throw bad('Supplier nahi mila');
    return docTotals(d.items, { supplierState: stateOf(v), roundOff: d.round_off });
  }
  if (d.vendor_id) throw bad('Sale mein supplier nahi aata');
  let c = null;
  if (d.customer_id) { c = await db.one('SELECT * FROM customers WHERE id=$1', [d.customer_id]); if (!c) throw bad('Party nahi mili'); }
  return docTotals(d.items, { placeOfSupply: stateOf(c), roundOff: d.round_off });
}

/** Unpaid amount of an invoice = total − receipts − credit notes against it. */
export async function invoiceDue(db, id) {
  const r = await db.one(`SELECT d.total - COALESCE((SELECT SUM(amount) FROM customer_receipts WHERE doc_id=d.id),0)
      - COALESCE((SELECT SUM(total) FROM trade_docs c WHERE c.against_id=d.id AND c.status<>'cancelled'),0) AS due FROM trade_docs d WHERE d.id=$1`, [id]);
  return Number(r.due);
}

export async function createDoc(db, ctx, input, { sourceId = null } = {}) {
  const d = parse(docSchema, input);
  await assertEditable(db, ctx, { site_id: d.site_id, dates: [d.date] });
  if (d.received > 0 && d.kind !== 'invoice') throw bad('Payment sirf Sale Invoice mein');
  if (d.kind === 'credit_note' && !d.customer_id) throw bad('Party chunein', { field: 'customer_id' });
  const t = await computeDoc(db, d);
  if (cmp(t.total, 0) <= 0) throw bad('Total 0 se zyada hona chahiye');
  if (d.kind === 'invoice') {
    if (cmp(d.received, t.total) > 0) throw bad('Mili hui rakam bill se zyada hai', { field: 'received' });
    if (!d.customer_id && cmp(d.received, t.total) !== 0) throw bad('Udhaar bill ke liye party chunein (bina party sirf poora cash sale)', { field: 'customer_id' });
  }
  if (d.against_id) {
    if (d.kind !== 'credit_note') throw bad('Against bill sirf credit note mein');
    const inv = await db.one(`SELECT * FROM trade_docs WHERE id=$1 AND kind='invoice' AND status='open' FOR UPDATE`, [d.against_id]);
    if (!inv || inv.customer_id !== d.customer_id) throw bad('Yeh invoice is party ka nahi hai');
    const used = await db.one(`SELECT COALESCE(SUM(total),0) t FROM trade_docs WHERE against_id=$1 AND status<>'cancelled'`, [inv.id]);
    if (cmp(add(used.t, t.total), inv.total) > 0) throw bad('Return ki rakam invoice se zyada hai');
  }
  const doc = await insertRow(db, 'trade_docs', {
    kind: d.kind, doc_no: await nextNumber(db, KINDS[d.kind].prefix, d.date), customer_id: d.customer_id ?? null, vendor_id: d.vendor_id ?? null, site_id: d.site_id ?? null, stock_site_id: d.stock_site_id ?? null,
    date: d.date, due_date: d.due_date ?? null, subtotal: t.subtotal, discount: t.discount, cgst: t.cgst, sgst: t.sgst, igst: t.igst, round_off: t.round_off, total: t.total,
    source_id: sourceId, against_id: d.against_id ?? null, ref_no: d.ref_no, note: d.note, created_by: ctx.user?.id,
  });
  for (const l of t.lines) await insertRow(db, 'trade_doc_items', { doc_id: doc.id, material_id: l.material_id ?? null, description: l.description, hsn: l.hsn, qty: l.qty, unit: l.unit, rate: l.rate, discount_pct: l.discount_pct, gst_rate: l.gst_rate, amount: l.amount, gst_amount: l.gst_amount });
  await moveStock(db, ctx, doc, t.lines);
  await audit(db, ctx, { action: 'create', entity: 'trade_docs', entity_id: doc.id, site_id: doc.site_id, value: { ...doc, items: t.lines } });
  if (d.received > 0) await addReceipt(db, ctx, { customer_id: d.customer_id ?? null, doc_id: doc.id, date: d.date, amount: d.received, mode: d.mode, ref: d.ref });
  return { ...doc, items: t.lines };
}

const STOCK_MOVE = { invoice: ['sale', -1], credit_note: ['sale_return', 1], debit_note: ['purchase_return', -1] };
/** Lines linked to an item move stock at the chosen godown / site; outgoing is refused when stock is short. */
async function moveStock(db, ctx, doc, lines, { reverse = false } = {}) {
  const m = STOCK_MOVE[doc.kind];
  if (!m || !doc.stock_site_id) return;
  for (const l of lines) {
    if (!l.material_id) continue;
    const mat = await db.one('SELECT last_rate FROM materials WHERE id=$1', [l.material_id]);
    if (!mat) throw bad('Item nahi mila');
    await move(db, ctx, { site_id: doc.stock_site_id, material_id: l.material_id, date: reverse ? today() : doc.date, qty: m[1] * Number(l.qty) * (reverse ? -1 : 1), kind: m[0], rate: mat.last_rate, ref_type: 'trade_doc', ref_id: doc.id, note: `${doc.doc_no}${reverse ? ' cancelled' : ''}` });
  }
}

const receiptSchema = z.object({ customer_id: zOpt, doc_id: zOpt, date: zDate, amount: zMoney(1e10, 1), mode: z.enum(MODES).optional().default('cash'), ref: zOptText(60) });
export async function addReceipt(db, ctx, input) {
  const d = parse(receiptSchema, input);
  await assertEditable(db, ctx, { site_id: null, dates: [d.date] });
  if (d.doc_id) {
    const inv = await db.one(`SELECT * FROM trade_docs WHERE id=$1 AND kind='invoice' AND status='open' FOR UPDATE`, [d.doc_id]);
    if (!inv) throw bad('Invoice nahi mila');
    if ((inv.customer_id ?? null) !== (d.customer_id ?? null)) throw bad('Yeh invoice is party ka nahi hai');
    const due = await invoiceDue(db, inv.id);
    if (cmp(d.amount, due) > 0) throw bad(`Bill ka baki sirf ₹${due} hai`);
  } else if (!d.customer_id) throw bad('Party chunein', { field: 'customer_id' });
  const row = await insertRow(db, 'customer_receipts', { ...d, created_by: ctx.user?.id });
  await audit(db, ctx, { action: 'create', entity: 'customer_receipts', entity_id: row.id, value: row });
  return row;
}

/** Estimate / proforma / order / challan → sale invoice dated today, same lines. */
export async function convertDoc(db, ctx, id) {
  const src = await db.one('SELECT * FROM trade_docs WHERE id=$1 FOR UPDATE', [id]);
  if (!src) throw notFound();
  if (!KINDS[src.kind].convertible) throw bad('Isse invoice nahi banta');
  if (src.status !== 'open') throw bad(src.status === 'converted' ? 'Iska invoice pehle ban chuka hai' : 'Yeh radd hai');
  if (!src.customer_id) throw bad('Pehle party honi chahiye');
  const items = await db.many('SELECT * FROM trade_doc_items WHERE doc_id=$1 ORDER BY id', [id]);
  const inv = await createDoc(db, ctx, { kind: 'invoice', customer_id: src.customer_id, site_id: src.site_id, stock_site_id: src.stock_site_id, date: today(), items, round_off: Number.isInteger(Number(src.total)), ref_no: src.doc_no, note: src.note }, { sourceId: src.id });
  await updateRow(db, 'trade_docs', id, { status: 'converted' });
  return inv;
}

export async function cancelDoc(db, ctx, id) {
  const d = await db.one('SELECT * FROM trade_docs WHERE id=$1 FOR UPDATE', [id]);
  if (!d) throw notFound();
  if (d.status !== 'open') throw bad('Yeh pehle se band hai');
  await assertEditable(db, { ...ctx, mode: 'update' }, { site_id: d.site_id, dates: [d.date] });
  if (d.kind === 'invoice') {
    const x = await db.one(`SELECT (SELECT COUNT(*) FROM customer_receipts WHERE doc_id=$1) + (SELECT COUNT(*) FROM trade_docs WHERE against_id=$1 AND status<>'cancelled') AS n`, [id]);
    if (Number(x.n) > 0) throw bad('Is bill par payment ya return hai — pehle use hatayein');
  }
  await moveStock(db, ctx, d, await db.many('SELECT * FROM trade_doc_items WHERE doc_id=$1 ORDER BY id', [id]), { reverse: true });
  const out = await updateRow(db, 'trade_docs', id, { status: 'cancelled' });
  if (d.source_id) await updateRow(db, 'trade_docs', d.source_id, { status: 'open' });
  await audit(db, ctx, { action: 'update', entity: 'trade_docs', entity_id: d.id, site_id: d.site_id, old: d, value: out });
  return out;
}

/** GST registers: RA bills + sale invoices − credit notes; GRNs − debit notes. */
export async function gstRows(db, from, to) {
  const p = [from, to];
  const sales = await db.many(`
    SELECT 'RA Bill' AS doc, b.bill_no, b.date, s.name AS site_name, s.client_name, s.client_gstin, b.gross AS taxable, b.gst_rate, b.cgst, b.sgst, b.igst, b.total
      FROM ra_bills b JOIN sites s ON s.id=b.site_id WHERE b.status <> 'cancelled' AND b.date BETWEEN $1 AND $2
    UNION ALL
    SELECT CASE d.kind WHEN 'invoice' THEN 'Invoice' ELSE 'Credit Note' END, d.doc_no, d.date, s.name, COALESCE(c.name,'Cash Sale'), c.gstin, x.sg*d.subtotal, NULL, x.sg*d.cgst, x.sg*d.sgst, x.sg*d.igst, x.sg*d.total
      FROM trade_docs d LEFT JOIN customers c ON c.id=d.customer_id LEFT JOIN sites s ON s.id=d.site_id CROSS JOIN LATERAL (SELECT CASE d.kind WHEN 'invoice' THEN 1 ELSE -1 END AS sg) x
     WHERE d.kind IN ('invoice','credit_note') AND d.status <> 'cancelled' AND d.date BETWEEN $1 AND $2
    ORDER BY date, bill_no`, p);
  const purchases = await db.many(`
    SELECT 'Purchase' AS doc, g.grn_no, g.bill_no, g.date, v.name AS vendor_name, v.gstin, g.subtotal AS taxable, g.cgst, g.sgst, g.igst, g.total
      FROM grns g LEFT JOIN vendors v ON v.id=g.vendor_id WHERE g.date BETWEEN $1 AND $2
    UNION ALL
    SELECT 'Debit Note', d.doc_no, NULL, d.date, v.name, v.gstin, -d.subtotal, -d.cgst, -d.sgst, -d.igst, -d.total
      FROM trade_docs d JOIN vendors v ON v.id=d.vendor_id WHERE d.kind='debit_note' AND d.status <> 'cancelled' AND d.date BETWEEN $1 AND $2
    ORDER BY date`, p);
  return { sales, purchases };
}

export const customerBalances = (db) => db.many(`
  SELECT c.*, c.opening_balance
      + COALESCE((SELECT SUM(CASE kind WHEN 'invoice' THEN total ELSE -total END) FROM trade_docs WHERE customer_id=c.id AND kind IN ('invoice','credit_note') AND status<>'cancelled'),0)
      - COALESCE((SELECT SUM(amount) FROM customer_receipts WHERE customer_id=c.id),0) AS balance
    FROM customers c ORDER BY c.name`);

/** Every party with one signed balance: + we will receive, − we have to give. */
export async function parties(db) {
  const [cust, vend, con, sites] = await Promise.all([customerBalances(db), vendorDues(db), contractorDues(db, null), db.many(`
    SELECT s.id, COALESCE(s.client_name, s.name) AS name, s.name AS site_name, s.client_gstin AS gstin,
           COALESCE((SELECT SUM(net_receivable) FROM ra_bills WHERE site_id=s.id AND status<>'cancelled'),0) - COALESCE((SELECT SUM(amount) FROM client_receipts WHERE site_id=s.id),0) AS balance
      FROM sites s WHERE NOT s.is_warehouse ORDER BY 2`)]);
  return [
    ...cust.map((c) => ({ ...c, type: 'customer', balance: Number(c.balance) })),
    ...vend.map((v) => ({ ...v, type: 'vendor', balance: sub(0, v.due) })),
    ...con.map((c) => ({ ...c, type: 'contractor', balance: sub(0, c.due) })),
    ...sites.map((s) => ({ ...s, type: 'client', balance: Number(s.balance) })),
  ].map((p) => ({ ...p, key: `${p.type}-${p.id}` }));
}

const CASH_SQL = `
  SELECT date, created_at, 'Payment-In' AS type, COALESCE((SELECT name FROM customers WHERE id=x.customer_id),'Cash Sale') AS party, x.ref AS note, mode, amount, NULL::bigint AS entry_id FROM customer_receipts x
  UNION ALL SELECT x.date, x.created_at, 'Client Payment', COALESCE(s.client_name, s.name), x.ref, x.mode, x.amount, NULL FROM client_receipts x JOIN sites s ON s.id=x.site_id
  UNION ALL SELECT x.date, x.created_at, 'Payment-Out', v.name, x.ref, x.mode, -x.amount, NULL FROM vendor_payments x JOIN vendors v ON v.id=x.vendor_id
  UNION ALL SELECT x.date, x.created_at, 'Contractor Payment', c.name, x.note, x.mode, -x.amount, NULL FROM contractor_payments x JOIN contractors c ON c.id=x.contractor_id
  UNION ALL SELECT x.date, x.created_at, 'Labour Payment', e.name, x.note, x.mode, -x.amount, NULL FROM labour_payments x JOIN employees e ON e.id=x.employee_id
  UNION ALL SELECT x.date, x.created_at, 'Labour Advance', e.name, x.note, 'cash', -x.amount, NULL FROM advances x JOIN employees e ON e.id=x.employee_id
  UNION ALL SELECT x.date, x.created_at, 'Expense', x.paid_to, COALESCE(x.description, x.category), x.mode, -x.amount, NULL FROM expenses x WHERE x.status='paid'
  UNION ALL SELECT date, created_at, CASE kind WHEN 'add' THEN 'Added' ELSE 'Reduced' END, NULL, note, account, CASE kind WHEN 'add' THEN amount ELSE -amount END, id FROM cash_entries WHERE kind IN ('add','reduce')
  UNION ALL SELECT date, created_at, CASE kind WHEN 'deposit' THEN 'Cash to Bank' ELSE 'Bank to Cash' END, NULL, note, 'cash', CASE kind WHEN 'deposit' THEN -amount ELSE amount END, id FROM cash_entries WHERE kind IN ('deposit','withdraw')
  UNION ALL SELECT date, created_at, CASE kind WHEN 'deposit' THEN 'Cash to Bank' ELSE 'Bank to Cash' END, NULL, note, 'bank', CASE kind WHEN 'deposit' THEN amount ELSE -amount END, id FROM cash_entries WHERE kind IN ('deposit','withdraw')`;

export async function cashBalances(db) {
  const r = await db.one(`SELECT COALESCE(SUM(amount) FILTER (WHERE mode='cash'),0) AS cash, COALESCE(SUM(amount) FILTER (WHERE mode<>'cash'),0) AS bank FROM (${CASH_SQL}) t`);
  return { cash: Number(r.cash), bank: Number(r.bank) };
}
/** Cash or bank book with running balance (opening = everything before `from`). */
export async function cashBook(db, { account, from, to }) {
  const w = account === 'cash' ? `mode='cash'` : `mode<>'cash'`;
  const open = Number((await db.one(`SELECT COALESCE(SUM(amount),0) o FROM (${CASH_SQL}) t WHERE ${w} AND date < $1`, [from])).o);
  let bal = open;
  const rows = (await db.many(`SELECT * FROM (${CASH_SQL}) t WHERE ${w} AND date BETWEEN $1 AND $2 ORDER BY date, created_at`, [from, to])).map((r) => {
    bal = add(bal, r.amount);
    return { ...r, money_in: r.amount > 0 ? r.amount : null, money_out: r.amount < 0 ? -r.amount : null, balance: bal };
  });
  return { account, from, to, opening: open, closing: bal, rows };
}
