import express from 'express';
import { crudRouter, insertRow, updateRow } from '../lib/crud.js';
import { r, ALL, SITE_STAFF } from '../lib/route.js';
import { z, zId, zDate, zOptText, zMoney, parse, getLimits } from '../lib/validate.js';
import { tx, many } from '../db.js';
import { canSite, assertSite } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { bad, notFound, forbidden } from '../lib/errors.js';

const toolsDef = {
  table: 'tools', createdBy: false,
  schema: z.object({
    code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(80), category: zOptText(40),
    site_id: z.union([zId, z.null()]).optional(), status: z.enum(['available', 'issued', 'repair', 'lost', 'scrapped']).optional(),
    purchase_date: z.string().optional().nullable(), value: z.coerce.number().min(0).max(1e8).optional(),
  }),
  roles: { read: ALL, create: ['owner', 'manager', 'accountant'], update: ['owner', 'manager', 'accountant'], delete: ['owner'] },
  list: {
    from: 'tools t LEFT JOIN sites s ON s.id=t.site_id LEFT JOIN employees e ON e.id=t.issued_to',
    select: 't.*, s.name AS site_name, e.name AS issued_to_name', filters: { site_id: 't.site_id', status: 't.status' }, search: ['t.name', 't.code'], order: 't.code',
  },
};

const moveSchema = z.object({
  kind: z.enum(['issue', 'return', 'transfer', 'repair', 'lost']),
  to_site_id: z.union([zId, z.null()]).optional(), employee_id: z.union([zId, z.null()]).optional(),
  date: zDate, note: zOptText(300),
});

export function toolsRouter() {
  const router = express.Router();
  const R = r(router);
  R.get('/:id/history', ALL, async (req) => many(`SELECT m.*, fs.name AS from_site, ts.name AS to_site, e.name AS employee_name FROM tool_moves m LEFT JOIN sites fs ON fs.id=m.from_site_id LEFT JOIN sites ts ON ts.id=m.to_site_id LEFT JOIN employees e ON e.id=m.employee_id WHERE tool_id=$1 ORDER BY m.date DESC, m.id DESC`, [req.params.id]));

  /** Issue / return / transfer a tool. Updates the register's current site/holder in the same transaction. */
  R.post('/:id/move', SITE_STAFF, (req, ctx) => tx(async (db) => {
    const t = await db.one('SELECT * FROM tools WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!t) throw notFound();
    const d = parse(moveSchema, req.body);
    if (t.site_id && !canSite(ctx, t.site_id) && d.kind !== 'transfer') throw forbidden('Yeh tool aapki site par nahi hai');
    let patch;
    if (d.kind === 'issue') {
      if (t.status === 'issued') throw bad('Tool pehle se kisi ko diya hua hai');
      if (!d.employee_id) throw bad('Kisko diya — worker chunein');
      patch = { status: 'issued', issued_to: d.employee_id, site_id: d.to_site_id ?? t.site_id };
    } else if (d.kind === 'return') {
      if (t.status !== 'issued' && t.status !== 'repair') throw bad('Tool issue nahi hai');
      patch = { status: 'available', issued_to: null, site_id: d.to_site_id ?? t.site_id };
    } else if (d.kind === 'transfer') {
      if (!d.to_site_id) throw bad('Kis site par bhejna hai');
      if (!canSite(ctx, d.to_site_id) && !canSite(ctx, t.site_id)) throw forbidden();
      patch = { site_id: d.to_site_id, status: 'available', issued_to: null };
    } else if (d.kind === 'repair') patch = { status: 'repair' };
    else patch = { status: 'lost', issued_to: null };
    if (d.kind !== 'transfer' && patch.site_id && patch.site_id !== t.site_id) assertSite(ctx, patch.site_id);
    const mv = await insertRow(db, 'tool_moves', { tool_id: t.id, kind: d.kind, from_site_id: t.site_id, to_site_id: patch.site_id ?? t.site_id, employee_id: d.employee_id ?? t.issued_to, date: d.date, note: d.note, created_by: ctx.user.id });
    const out = await updateRow(db, 'tools', t.id, patch);
    await audit(db, ctx, { action: 'update', entity: 'tools', entity_id: t.id, site_id: out.site_id, old: t, value: { ...out, move: mv.kind } });
    return out;
  }));
  router.use('/', crudRouter(toolsDef));
  return router;
}

export const EXPENSE_CATEGORIES = ['material', 'labour', 'machinery', 'chai_nashta', 'bhada', 'misc'];

export const expensesDef = {
  table: 'expenses', siteCol: 'site_id', dateCol: 'date',
  schema: z.object({
    site_id: zId, date: zDate, category: z.enum(EXPENSE_CATEGORIES), amount: zMoney(1e8, 1),
    description: zOptText(300), paid_to: zOptText(100), status: z.enum(['paid', 'pending']).optional(),
    mode: z.enum(['cash', 'bank', 'upi', 'cheque']).optional(), photo_id: z.union([zId, z.null()]).optional(), vendor_id: z.union([zId, z.null()]).optional(),
  }),
  roles: { read: ALL, create: ALL, update: ALL, delete: ['owner', 'accountant', 'munshi', 'manager'] },
  list: {
    from: 'expenses t JOIN sites s ON s.id=t.site_id LEFT JOIN users u ON u.id=t.created_by',
    select: 't.*, s.name AS site_name, u.name AS created_by_name', filters: { site_id: 't.site_id', category: 't.category', status: 't.status' }, search: ['t.description', 't.paid_to'], order: 't.date DESC, t.id DESC',
  },
  async beforeCreate(db, ctx, d) {
    if (d.amount > getLimits().expense_max) throw bad(`Ek kharcha ₹${getLimits().expense_max} se zyada nahi — Owner se baat karein`, { field: 'amount' });
  },
  async beforeUpdate(db, ctx, d, old) {
    if (d.status && d.status !== old.status && !['owner', 'accountant'].includes(ctx.user.role)) throw forbidden('Paid/Pending sirf Owner/Accountant badal sakte hain');
    if (d.amount > getLimits().expense_max) throw bad('Kharcha limit se zyada');
  },
  async afterCreate(db, ctx, row) { if (row.photo_id) await db.q(`UPDATE files SET entity='expense', entity_id=$2 WHERE id=$1`, [row.photo_id, row.id]); },
};

export function expensesRouter() {
  const router = express.Router();
  const R = r(router);
  R.get('/summary', ALL, async (req, ctx) => {
    const p = [req.query.from || '1900-01-01', req.query.to || '2999-12-31'];
    let w = '';
    if (ctx.sites !== null) { p.push(ctx.sites); w += ` AND site_id = ANY($3::int[])`; }
    if (req.query.site_id) { assertSite(ctx, req.query.site_id); p.push(Number(req.query.site_id)); w += ` AND site_id=$${p.length}`; }
    return many(`SELECT category, status, COUNT(*) AS n, SUM(amount) AS total FROM expenses WHERE date BETWEEN $1 AND $2 ${w} GROUP BY category, status ORDER BY category`, p);
  });
  router.use('/', crudRouter(expensesDef));
  return router;
}
