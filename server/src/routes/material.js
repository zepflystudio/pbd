import express from 'express';
import { crudRouter, insertRow, updateRow } from '../lib/crud.js';
import { r, ALL, FIN, SITE_STAFF } from '../lib/route.js';
import { z, zId, zDate, zPhone, zOptText, parse, checkRate, getLimits } from '../lib/validate.js';
import { tx, many, one, dbRoot } from '../db.js';
import { lineTotals, isValidGstin, COMPANY_STATE_CODE } from '../lib/calc/gst.js';
import { transferReceiveQty, weightedAvgRate } from '../lib/calc/stock.js';
import { move, siteStock, lowStockBySite } from '../services/stock.js';
import { assertSite, canSite, siteSql } from '../middleware/auth.js';
import { assertEditable } from '../lib/guard.js';
import { audit } from '../lib/audit.js';
import { bad, notFound, forbidden } from '../lib/errors.js';
import { nextNumber } from '../services/numbering.js';
import { today } from '../lib/dates.js';
import { emit } from '../services/events.js';
import { cmp, add } from '../lib/money.js';

export const MAT_UNITS = ['bag', 'bora', 'ton', 'kg', 'cft', 'cum', 'nag', 'sqft', 'rft', 'ltr', 'trolley', 'brass', 'piece', 'box', 'meter'];

const materialsDef = {
  table: 'materials', createdBy: false,
  schema: z.object({
    name: z.string().trim().min(2).max(80), unit: z.enum(MAT_UNITS), category: zOptText(40), hsn: zOptText(10),
    gst_rate: z.coerce.number().refine((v) => [0, 5, 12, 18, 28].includes(v), 'GST 0/5/12/18/28').optional(),
    min_stock: z.coerce.number().min(0).max(1e7).optional(), reorder_qty: z.coerce.number().min(0).max(1e7).optional(),
    last_rate: z.coerce.number().min(0).max(1e7).optional(), sale_price: z.coerce.number().min(0).max(1e7).optional(), preferred_vendor_id: z.union([zId, z.null()]).optional(), active: z.boolean().optional(),
  }),
  roles: { read: ALL, create: ['owner', 'accountant', 'manager'], update: FIN, delete: ['owner'] },
  list: { search: ['t.name', 't.category'], order: 't.name' },
};

const vendorsDef = {
  table: 'vendors', createdBy: false,
  schema: z.object({ name: z.string().trim().min(2).max(100), phone: zPhone, gstin: zOptText(15).refine((g) => !g || isValidGstin(g), 'GSTIN galat hai'), state_code: z.string().regex(/^\d{2}$/).optional(), address: zOptText(300), opening_balance: z.coerce.number().min(-1e10).max(1e10).optional(), active: z.boolean().optional() }),
  roles: { read: ALL, create: ['owner', 'accountant', 'manager', 'munshi'], update: FIN, delete: ['owner'] },
  list: { search: ['t.name', 't.gstin', 't.phone'], order: 't.name' },
  async beforeCreate(db, ctx, d) { if (d.gstin && !d.state_code) d.state_code = d.gstin.slice(0, 2); },
};

const requestsDef = {
  table: 'material_requests', siteCol: 'site_id',
  schema: z.object({ site_id: zId, material_id: zId, qty: z.coerce.number().gt(0).max(1e6), needed_by: z.string().optional().nullable(), status: z.enum(['open', 'approved', 'ordered', 'rejected', 'fulfilled']).optional(), note: zOptText(300) }),
  roles: { read: ALL, create: SITE_STAFF, update: ['owner', 'accountant', 'manager'], delete: ['owner', 'manager'] },
  list: { from: 'material_requests t JOIN materials m ON m.id=t.material_id JOIN sites s ON s.id=t.site_id', select: 't.*, m.name AS material_name, m.unit, s.name AS site_name', filters: { site_id: 't.site_id', status: 't.status' }, order: 't.created_at DESC' },
  async beforeUpdate(db, ctx, d) { if (d.status && ['approved', 'rejected'].includes(d.status) && !['owner', 'accountant'].includes(ctx.user.role)) throw forbidden('Approve sirf Owner/Accountant'); },
};

const itemSchema = z.object({ material_id: zId, qty: z.coerce.number().gt(0, 'Qty 0 se zyada').max(1e6), rate: z.coerce.number().min(0).max(1e7), gst_rate: z.coerce.number().refine((v) => [0, 5, 12, 18, 28].includes(v)).optional() });
const poSchema = z.object({ vendor_id: z.union([zId, z.null()]).optional(), site_id: zId, date: zDate, items: z.array(itemSchema).min(1), note: zOptText(300) });
const grnSchema = z.object({
  po_id: z.union([zId, z.null()]).optional(), vendor_id: z.union([zId, z.null()]).optional(), site_id: zId, date: zDate,
  challan_no: zOptText(40), bill_no: zOptText(40), vehicle_no: zOptText(20), photo_id: z.union([zId, z.null()]).optional(),
  items: z.array(itemSchema).min(1, 'Kam se kam ek item'), note: zOptText(300),
});
const consumeSchema = z.object({ site_id: zId, date: zDate, material_id: zId, qty: z.coerce.number().gt(0, 'Qty 0 se zyada'), stage: zOptText(40), note: zOptText(300) });
const transferSchema = z.object({ from_site_id: zId, to_site_id: zId, material_id: zId, qty: z.coerce.number().gt(0), date: zDate, note: zOptText(300) });

async function stateOf(db, vendorId) {
  if (!vendorId) return COMPANY_STATE_CODE;
  const v = await db.one('SELECT state_code, gstin FROM vendors WHERE id=$1', [vendorId]);
  if (!v) throw bad('Vendor nahi mila');
  return v.state_code || (v.gstin ? v.gstin.slice(0, 2) : COMPANY_STATE_CODE);
}

async function withMaterialRates(db, items) {
  const mats = new Map((await db.many('SELECT * FROM materials WHERE id = ANY($1::int[])', [items.map((i) => i.material_id)])).map((m) => [m.id, m]));
  return items.map((i) => {
    const m = mats.get(i.material_id);
    if (!m) throw bad(`Material #${i.material_id} nahi mila`);
    if (Number(i.qty) > getLimits().qty_max) throw bad(`${m.name}: qty bahut zyada`);
    return { ...i, gst_rate: i.gst_rate ?? Number(m.gst_rate), name: m.name, unit: m.unit };
  });
}

/** Creates a GRN: GST-correct totals, stock in, PO received qty, last rate. Shared with AI bill-reading confirm. */
export async function createGrn(db, ctx, input) {
  const d = parse(grnSchema, input);
  assertSite(ctx, d.site_id);
  await assertEditable(db, ctx, { site_id: d.site_id, dates: [d.date] });
  let vendorId = d.vendor_id ?? null;
  let po = null;
  if (d.po_id) {
    po = await db.one('SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE', [d.po_id]);
    if (!po) throw bad('PO nahi mila');
    if (['cancelled', 'received', 'draft'].includes(po.status)) throw bad(`PO status "${po.status}" — maal nahi le sakte`);
    if (po.site_id !== d.site_id) throw bad('PO dusri site ka hai');
    vendorId = vendorId || po.vendor_id;
  }
  for (const i of d.items) if (Number(i.rate) > 0) checkRate(i.rate);
  const items = await withMaterialRates(db, d.items);
  const t = lineTotals(items, { placeOfSupply: COMPANY_STATE_CODE, supplierState: await stateOf(db, vendorId) });
  const grn = await insertRow(db, 'grns', {
    grn_no: await nextNumber(db, 'GRN', d.date), po_id: d.po_id ?? null, vendor_id: vendorId, site_id: d.site_id, date: d.date,
    challan_no: d.challan_no, bill_no: d.bill_no, vehicle_no: d.vehicle_no, photo_id: d.photo_id ?? null,
    subtotal: t.subtotal, cgst: t.cgst, sgst: t.sgst, igst: t.igst, total: t.total, note: d.note, created_by: ctx.user?.id,
  });
  for (const l of t.lines) {
    await insertRow(db, 'grn_items', { grn_id: grn.id, material_id: l.material_id, qty: l.qty, rate: l.rate, gst_rate: l.gst_rate, amount: l.amount, gst_amount: l.gst_amount });
    await move(db, ctx, { site_id: d.site_id, material_id: l.material_id, date: d.date, qty: l.qty, kind: 'grn', rate: l.rate, ref_type: 'grn', ref_id: grn.id });
    if (Number(l.rate) > 0) await db.q('UPDATE materials SET last_rate=$2 WHERE id=$1', [l.material_id, l.rate]);
    if (po) await db.q('UPDATE po_items SET received_qty = received_qty + $3 WHERE po_id=$1 AND material_id=$2', [po.id, l.material_id, l.qty]);
  }
  if (po) {
    const left = await db.one('SELECT COUNT(*) FILTER (WHERE received_qty < qty) AS open FROM po_items WHERE po_id=$1', [po.id]);
    await db.q('UPDATE purchase_orders SET status=$2 WHERE id=$1', [po.id, Number(left.open) === 0 ? 'received' : 'partly_received']);
  }
  if (d.photo_id) await db.q(`UPDATE files SET entity='grn', entity_id=$2 WHERE id=$1`, [d.photo_id, grn.id]);
  await audit(db, ctx, { action: 'create', entity: 'grns', entity_id: grn.id, site_id: grn.site_id, value: { ...grn, items: t.lines } });
  emit('grns.created', grn);
  return { ...grn, items: t.lines };
}

export async function consume(db, ctx, input) {
  const d = parse(consumeSchema, input);
  assertSite(ctx, d.site_id);
  await assertEditable(db, ctx, { site_id: d.site_id, dates: [d.date] });
  const hist = await db.many(`SELECT qty, rate FROM stock_moves WHERE site_id=$1 AND material_id=$2 AND qty > 0`, [d.site_id, d.material_id]);
  return move(db, ctx, { site_id: d.site_id, material_id: d.material_id, date: d.date, qty: -Number(d.qty), kind: 'consume', rate: weightedAvgRate(hist), stage: d.stage, note: d.note });
}

export function materialRouter() {
  const router = express.Router();
  const R = r(router);
  router.use('/materials', crudRouter(materialsDef));
  router.use('/vendors', crudRouter(vendorsDef));
  router.use('/requests', crudRouter(requestsDef));

  // ---- Stock ----
  R.get('/stock', ALL, async (req, ctx) => {
    let ids = ctx.sites;
    if (req.query.site_id) { assertSite(ctx, req.query.site_id); ids = [Number(req.query.site_id)]; }
    const rows = await siteStock(dbRoot, ids);
    return rows.map((x) => ({ ...x, low: Number(x.min_stock) > 0 && Number(x.balance) < Number(x.min_stock), days_left: Number(x.avg_daily_use) > 0 ? Math.round((Number(x.balance) / Number(x.avg_daily_use)) * 10) / 10 : null }));
  });
  R.get('/moves', ALL, async (req, ctx) => {
    const p = []; let w = 'WHERE 1=1' + siteSql(ctx, 's.site_id', p);
    for (const k of ['site_id', 'material_id', 'kind']) if (req.query[k]) { p.push(req.query[k]); w += ` AND s.${k}=$${p.length}`; }
    if (req.query.from) { p.push(req.query.from); w += ` AND s.date >= $${p.length}::date`; }
    if (req.query.to) { p.push(req.query.to); w += ` AND s.date <= $${p.length}::date`; }
    return many(`SELECT s.*, m.name AS material_name, m.unit, si.name AS site_name FROM stock_moves s JOIN materials m ON m.id=s.material_id JOIN sites si ON si.id=s.site_id ${w} ORDER BY s.date DESC, s.id DESC LIMIT 2000`, p);
  });
  R.get('/low-stock', ALL, (req, ctx) => lowStockBySite(dbRoot, ctx.sites));

  /** Draft PO(s) for low stock at a site, grouped by preferred vendor. Needs approval before use. */
  R.post('/low-stock/draft-po', ['owner', 'accountant', 'manager'], (req, ctx) => tx(async (db) => {
    const site = Number(req.body.site_id); assertSite(ctx, site);
    return draftPoForLowStock(db, ctx, site);
  }));

  R.post('/consume', SITE_STAFF, (req, ctx) => tx((db) => consume(db, ctx, req.body)));
  R.post('/adjust', ['owner'], (req, ctx) => tx(async (db) => {
    const d = parse(z.object({ site_id: zId, material_id: zId, date: zDate, qty: z.coerce.number().refine((v) => v !== 0), note: z.string().min(3, 'Karan likhein').max(300) }), req.body);
    await assertEditable(db, ctx, { site_id: d.site_id, dates: [d.date] });
    return move(db, ctx, { ...d, kind: 'adjust' });
  }));
  R.post('/opening', ['owner', 'accountant'], (req, ctx) => tx(async (db) => {
    const d = parse(z.object({ site_id: zId, material_id: zId, date: zDate, qty: z.coerce.number().gt(0), rate: z.coerce.number().min(0).optional() }), req.body);
    return move(db, ctx, { ...d, kind: 'opening', rate: d.rate || 0 });
  }));

  // ---- Purchase orders ----
  R.get('/po', ALL, async (req, ctx) => {
    const p = []; let w = 'WHERE 1=1' + siteSql(ctx, 'po.site_id', p);
    if (req.query.status) { p.push(req.query.status); w += ` AND po.status=$${p.length}`; }
    const pos = await many(`SELECT po.*, v.name AS vendor_name, s.name AS site_name FROM purchase_orders po LEFT JOIN vendors v ON v.id=po.vendor_id JOIN sites s ON s.id=po.site_id ${w} ORDER BY po.date DESC, po.id DESC LIMIT 500`, p);
    const items = pos.length ? await many(`SELECT pi.*, m.name, m.unit FROM po_items pi JOIN materials m ON m.id=pi.material_id WHERE po_id = ANY($1::bigint[])`, [pos.map((x) => x.id)]) : [];
    return pos.map((po) => ({ ...po, items: items.filter((i) => i.po_id === po.id) }));
  });
  R.post('/po', ['owner', 'accountant', 'manager'], (req, ctx) => tx(async (db) => createPo(db, ctx, req.body)));
  R.post('/po/:id/approve', ['owner', 'accountant'], (req, ctx) => tx(async (db) => setPoStatus(db, ctx, req.params.id, 'approved', ['draft'])), { status200: true });
  R.post('/po/:id/cancel', ['owner', 'accountant'], (req, ctx) => tx(async (db) => setPoStatus(db, ctx, req.params.id, 'cancelled', ['draft', 'approved'])), { status200: true });

  // ---- GRN (material in) ----
  R.get('/grn', ALL, async (req, ctx) => {
    const p = []; let w = 'WHERE 1=1' + siteSql(ctx, 'g.site_id', p);
    for (const k of ['site_id', 'vendor_id']) if (req.query[k]) { p.push(req.query[k]); w += ` AND g.${k}=$${p.length}`; }
    if (req.query.from) { p.push(req.query.from); w += ` AND g.date >= $${p.length}::date`; }
    if (req.query.to) { p.push(req.query.to); w += ` AND g.date <= $${p.length}::date`; }
    const g = await many(`SELECT g.*, v.name AS vendor_name, s.name AS site_name FROM grns g LEFT JOIN vendors v ON v.id=g.vendor_id JOIN sites s ON s.id=g.site_id ${w} ORDER BY g.date DESC, g.id DESC LIMIT 1000`, p);
    const items = g.length ? await many(`SELECT gi.*, m.name, m.unit FROM grn_items gi JOIN materials m ON m.id=gi.material_id WHERE grn_id = ANY($1::bigint[])`, [g.map((x) => x.id)]) : [];
    return g.map((x) => ({ ...x, items: items.filter((i) => i.grn_id === x.id) }));
  });
  R.post('/grn', SITE_STAFF.concat('accountant'), (req, ctx) => tx((db) => createGrn(db, ctx, req.body)));

  // ---- Transfers: sender dispatches, receiver confirms ----
  R.get('/transfers', ALL, async (req, ctx) => {
    const p = []; let w = 'WHERE 1=1';
    if (ctx.sites !== null) { p.push(ctx.sites); w += ` AND (t.from_site_id = ANY($1::int[]) OR t.to_site_id = ANY($1::int[]))`; }
    if (req.query.status) { p.push(req.query.status); w += ` AND t.status=$${p.length}`; }
    return many(`SELECT t.*, m.name AS material_name, m.unit, fs.name AS from_site, ts.name AS to_site, du.name AS dispatched_by_name, ru.name AS received_by_name
                   FROM transfers t JOIN materials m ON m.id=t.material_id JOIN sites fs ON fs.id=t.from_site_id JOIN sites ts ON ts.id=t.to_site_id
                   LEFT JOIN users du ON du.id=t.dispatched_by LEFT JOIN users ru ON ru.id=t.received_by ${w} ORDER BY t.created_at DESC LIMIT 500`, p);
  });
  R.post('/transfers', SITE_STAFF, (req, ctx) => tx(async (db) => {
    const d = parse(transferSchema, req.body);
    if (d.from_site_id === d.to_site_id) throw bad('Dono site alag honi chahiye');
    if (!canSite(ctx, d.from_site_id) && !canSite(ctx, d.to_site_id)) throw forbidden('In site mein se koi aapko assign nahi');
    const row = await insertRow(db, 'transfers', { ...d, status: 'requested', created_by: ctx.user.id });
    await audit(db, ctx, { action: 'create', entity: 'transfers', entity_id: row.id, site_id: d.from_site_id, value: row });
    return row;
  }));
  R.post('/transfers/:id/dispatch', SITE_STAFF, (req, ctx) => tx(async (db) => {
    const t = await db.one('SELECT * FROM transfers WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!t) throw notFound();
    if (t.status !== 'requested') throw bad('Yeh transfer pehle hi bheja ja chuka hai');
    if (!canSite(ctx, t.from_site_id)) throw forbidden('Sirf bhejne wali site ka staff dispatch kar sakta hai');
    const hist = await db.many(`SELECT qty, rate FROM stock_moves WHERE site_id=$1 AND material_id=$2 AND qty > 0`, [t.from_site_id, t.material_id]);
    const rate = weightedAvgRate(hist);
    await move(db, ctx, { site_id: t.from_site_id, material_id: t.material_id, date: today(), qty: -Number(t.qty), kind: 'transfer_out', rate, ref_type: 'transfer', ref_id: t.id });
    const out = await updateRow(db, 'transfers', t.id, { status: 'dispatched', dispatched_by: ctx.user.id, dispatched_at: new Date() });
    await audit(db, ctx, { action: 'update', entity: 'transfers', entity_id: t.id, site_id: t.from_site_id, old: t, value: out });
    emit('transfers.dispatched', out);
    return out;
  }), { status200: true });
  R.post('/transfers/:id/receive', SITE_STAFF, (req, ctx) => tx(async (db) => {
    const t = await db.one('SELECT * FROM transfers WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!t) throw notFound();
    if (t.status !== 'dispatched') throw bad('Pehle bhejne wali site dispatch confirm kare');
    if (!canSite(ctx, t.to_site_id)) throw forbidden('Sirf lene wali site ka staff receive kar sakta hai');
    if (t.dispatched_by === ctx.user.id && ctx.user.role !== 'owner') throw forbidden('Bhejne wala aur lene wala alag vyakti hone chahiye');
    const { received, shortage } = transferReceiveQty(t.qty, req.body?.received_qty);
    const outMove = await db.one(`SELECT rate FROM stock_moves WHERE ref_type='transfer' AND ref_id=$1 AND kind='transfer_out'`, [t.id]);
    await move(db, ctx, { site_id: t.to_site_id, material_id: t.material_id, date: today(), qty: received, kind: 'transfer_in', rate: outMove?.rate || 0, ref_type: 'transfer', ref_id: t.id, note: Number(shortage) > 0 ? `Shortage ${shortage}` : null });
    const out = await updateRow(db, 'transfers', t.id, { status: 'received', received_qty: received, received_by: ctx.user.id, received_at: new Date(), note: req.body?.note ?? t.note });
    await audit(db, ctx, { action: 'update', entity: 'transfers', entity_id: t.id, site_id: t.to_site_id, old: t, value: out });
    return { ...out, shortage };
  }), { status200: true });
  R.post('/transfers/:id/cancel', SITE_STAFF, (req, ctx) => tx(async (db) => {
    const t = await db.one('SELECT * FROM transfers WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!t) throw notFound();
    if (t.status !== 'requested') throw bad('Dispatch ke baad cancel nahi');
    if (!canSite(ctx, t.from_site_id) && !canSite(ctx, t.to_site_id)) throw forbidden();
    const out = await updateRow(db, 'transfers', t.id, { status: 'cancelled' });
    await audit(db, ctx, { action: 'update', entity: 'transfers', entity_id: t.id, old: t, value: out });
    return out;
  }), { status200: true });

  return router;
}

export async function createPo(db, ctx, input, { auto = false } = {}) {
  const d = parse(poSchema, input);
  assertSite(ctx, d.site_id);
  const items = await withMaterialRates(db, d.items);
  const t = lineTotals(items, { supplierState: await stateOf(db, d.vendor_id) });
  const po = await insertRow(db, 'purchase_orders', {
    po_no: await nextNumber(db, 'PO', d.date), vendor_id: d.vendor_id ?? null, site_id: d.site_id, date: d.date, status: 'draft', auto,
    subtotal: t.subtotal, gst: t.gst, total: t.total, note: d.note, created_by: ctx.user?.id ?? null,
  });
  for (const l of t.lines) await insertRow(db, 'po_items', { po_id: po.id, material_id: l.material_id, qty: l.qty, rate: l.rate, gst_rate: l.gst_rate, amount: l.amount });
  await audit(db, ctx, { action: 'create', entity: 'purchase_orders', entity_id: po.id, site_id: po.site_id, value: { ...po, items: t.lines } });
  return { ...po, items: t.lines };
}

async function setPoStatus(db, ctx, id, status, from) {
  const po = await db.one('SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE', [id]);
  if (!po) throw notFound();
  if (!from.includes(po.status)) throw bad(`PO status "${po.status}" se "${status}" nahi ho sakta`);
  assertSite(ctx, po.site_id);
  const out = await updateRow(db, 'purchase_orders', po.id, { status });
  await audit(db, ctx, { action: 'update', entity: 'purchase_orders', entity_id: po.id, site_id: po.site_id, old: po, value: out });
  return out;
}

export async function draftPoForLowStock(db, ctx, siteId) {
  const low = (await lowStockBySite(db, [siteId])).filter((l) => l.site_id === siteId);
  if (!low.length) return { created: [], message: 'Koi maal kam nahi hai' };
  const open = await db.many(`SELECT pi.material_id FROM po_items pi JOIN purchase_orders po ON po.id=pi.po_id WHERE po.site_id=$1 AND po.status IN ('draft','approved','partly_received')`, [siteId]);
  const already = new Set(open.map((o) => o.material_id));
  const todo = low.filter((l) => !already.has(l.material_id));
  if (!todo.length) return { created: [], message: 'Kam maal ke PO pehle se khule hain' };
  const mats = new Map((await db.many('SELECT id, preferred_vendor_id FROM materials WHERE id = ANY($1::int[])', [todo.map((t) => t.material_id)])).map((m) => [m.id, m.preferred_vendor_id]));
  const byVendor = new Map();
  for (const t of todo) { const v = mats.get(t.material_id) ?? null; if (!byVendor.has(v)) byVendor.set(v, []); byVendor.get(v).push(t); }
  const created = [];
  for (const [vendor, list] of byVendor) {
    created.push(await createPo(db, ctx, { vendor_id: vendor, site_id: siteId, date: today(), items: list.map((l) => ({ material_id: l.material_id, qty: l.suggested_qty, rate: l.rate })), note: 'Low stock — auto draft' }, { auto: true }));
  }
  return { created };
}

export { add, cmp };
