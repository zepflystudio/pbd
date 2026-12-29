import express from 'express';
import { crudRouter, deleteEntity } from '../lib/crud.js';
import { z, zId, zDate, zPhone, zOptText, parse, checkDihadi, getLimits, zMoney } from '../lib/validate.js';
import { r, ALL, FIN, SITE_STAFF } from '../lib/route.js';
import { tx, many, one } from '../db.js';
import { saveAttendance } from '../services/attendance.js';
import { computePayroll } from '../lib/calc/payroll.js';
import { assertSite, siteSql, canSite } from '../middleware/auth.js';
import { forbidden, bad } from '../lib/errors.js';
import { randomToken } from '../lib/crypto.js';
import { today, isIsoDate } from '../lib/dates.js';

export const EMP_TYPES = ['mistri', 'beldar', 'helper', 'operator', 'driver', 'chowkidar', 'staff', 'supervisor', 'munshi'];

const employeeSchema = z.object({
  name: z.string().trim().min(2, 'Naam bharein').max(80),
  phone: zPhone,
  type: z.enum(EMP_TYPES),
  dihadi_rate: z.coerce.number().min(0).max(100000),
  ot_rate: z.coerce.number().min(0).max(5000).optional(),
  default_site_id: z.union([zId, z.null()]).optional(),
  shift_start: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  active: z.boolean().optional(),
  tracking_enabled: z.boolean().optional(),
});

const LABOUR_TYPES = new Set(['mistri', 'beldar', 'helper', 'operator', 'driver', 'chowkidar']);

export const employeesDef = {
  table: 'employees', entity: 'employees', siteCol: null, dateCol: null, createdBy: false,
  schema: employeeSchema,
  roles: { read: ALL, create: ['owner', 'manager', 'munshi', 'accountant'], update: ['owner', 'manager', 'munshi', 'accountant'], delete: ['owner'] },
  list: { filters: { type: 't.type', site_id: 't.default_site_id', active: 't.active' }, search: ['t.name', 't.phone'], order: 't.active DESC, t.type, t.name',
    select: 't.id, t.name, t.phone, t.type, t.dihadi_rate, t.ot_rate, t.default_site_id, t.active, t.tracking_enabled, t.shift_start, t.created_at' },
  async beforeCreate(db, ctx, d) {
    if (LABOUR_TYPES.has(d.type)) checkDihadi(d.dihadi_rate);
    if (d.default_site_id && !canSite(ctx, d.default_site_id)) throw forbidden('Yeh site aapko assign nahi hai');
    d.track_token = randomToken(18);
  },
  async beforeUpdate(db, ctx, d, old) {
    const rateChange = (d.dihadi_rate !== undefined && Number(d.dihadi_rate) !== Number(old.dihadi_rate)) || (d.ot_rate !== undefined && Number(d.ot_rate) !== Number(old.ot_rate));
    if (rateChange && !['owner', 'accountant'].includes(ctx.user.role)) throw forbidden('Rate sirf Owner/Accountant badal sakte hain');
    if (d.dihadi_rate !== undefined && LABOUR_TYPES.has(d.type || old.type)) checkDihadi(d.dihadi_rate);
    if (d.tracking_enabled !== undefined && ctx.user.role !== 'owner') throw forbidden('Tracking sirf Owner chalu kar sakte hain');
  },
  extend(router, R) {
    R.get('/:id/track-link', ['owner'], async (req) => {
      const e = await one('SELECT id, name, track_token FROM employees WHERE id=$1', [req.params.id]);
      if (!e) throw bad('Nahi mila');
      return { id: e.id, name: e.name, path: `/track/?t=${e.track_token}` };
    });
    R.post('/:id/track-link/reset', ['owner'], async (req) => {
      const t = randomToken(18);
      await one('UPDATE employees SET track_token=$2 WHERE id=$1 RETURNING id', [req.params.id, t]);
      return { path: `/track/?t=${t}` };
    }, { status200: true });
  },
};

const advanceSchema = z.object({
  site_id: zId, employee_id: zId, date: zDate, kind: z.enum(['advance', 'kharchi']),
  amount: zMoney(1e7, 1), note: zOptText(300),
});
export const advancesDef = {
  table: 'advances', siteCol: 'site_id', dateCol: 'date', schema: advanceSchema,
  roles: { read: ALL, create: ['owner', 'munshi', 'accountant', 'manager'], update: ['owner', 'munshi', 'accountant'], delete: ['owner', 'munshi', 'accountant'] },
  list: { from: 'advances t JOIN employees e ON e.id=t.employee_id', select: 't.*, e.name AS employee_name, e.type AS employee_type', filters: { site_id: 't.site_id', employee_id: 't.employee_id', kind: 't.kind' }, order: 't.date DESC, t.id DESC' },
  async beforeCreate(db, ctx, d) {
    if (d.amount > getLimits().advance_max) throw bad(`Advance ₹${getLimits().advance_max} se zyada nahi`, { field: 'amount' });
  },
};

const paymentSchema = z.object({
  site_id: zId, employee_id: zId, date: zDate, amount: zMoney(1e7, 1),
  mode: z.enum(['cash', 'bank', 'upi', 'cheque']).optional(),
  period_from: z.string().refine(isIsoDate).optional().nullable(), period_to: z.string().refine(isIsoDate).optional().nullable(),
  note: zOptText(300),
});
export const labourPaymentsDef = {
  table: 'labour_payments', siteCol: 'site_id', dateCol: 'date', schema: paymentSchema,
  roles: { read: ['owner', 'accountant', 'manager', 'munshi'], create: FIN, update: FIN, delete: FIN },
  list: { from: 'labour_payments t JOIN employees e ON e.id=t.employee_id', select: 't.*, e.name AS employee_name', filters: { site_id: 't.site_id', employee_id: 't.employee_id' }, order: 't.date DESC' },
};

export function labourRouter() {
  const router = express.Router();
  router.use('/employees', crudRouter(employeesDef));
  router.use('/advances', crudRouter(advancesDef));
  router.use('/labour-payments', crudRouter(labourPaymentsDef));
  const R = r(router);

  // Attendance sheet for a site & date: all relevant workers with today's status (if any).
  R.get('/attendance', ALL, async (req, ctx) => {
    const site = Number(req.query.site_id); const date = String(req.query.date || today());
    assertSite(ctx, site);
    if (!isIsoDate(date)) throw bad('Date galat hai');
    return many(
      `SELECT e.id AS employee_id, e.name, e.type, e.dihadi_rate, e.default_site_id,
              a.id, a.status, a.ot_hours, a.rate, a.amount, a.in_time, a.out_time, a.late_minutes, a.source, a.site_id AS att_site_id
         FROM employees e
         LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = $2
        WHERE e.active AND (e.type IN ('mistri','beldar','helper','operator','driver','chowkidar') OR e.dihadi_rate > 0 OR a.id IS NOT NULL) AND (e.default_site_id = $1 OR a.site_id = $1 OR e.default_site_id IS NULL)
        ORDER BY CASE e.type WHEN 'mistri' THEN 0 ELSE 1 END, e.name`, [site, date]);
  });

  R.get('/attendance/list', ALL, async (req, ctx) => {
    const params = [];
    let w = 'WHERE 1=1' + siteSql(ctx, 'a.site_id', params);
    for (const [k, col] of [['site_id', 'a.site_id'], ['employee_id', 'a.employee_id']]) if (req.query[k]) { params.push(req.query[k]); w += ` AND ${col}=$${params.length}`; }
    if (req.query.from) { params.push(req.query.from); w += ` AND a.date >= $${params.length}::date`; }
    if (req.query.to) { params.push(req.query.to); w += ` AND a.date <= $${params.length}::date`; }
    return many(`SELECT a.*, e.name, e.type, s.name AS site_name FROM attendance a JOIN employees e ON e.id=a.employee_id JOIN sites s ON s.id=a.site_id ${w} ORDER BY a.date DESC, e.name LIMIT 5000`, params);
  });

  R.post('/attendance', SITE_STAFF, (req, ctx) => tx((db) => saveAttendance(db, ctx, req.body)));

  R.delete('/attendance/:id', SITE_STAFF, (req, ctx) => tx((db) => deleteEntity(db, ctx, { table: 'attendance', siteCol: 'site_id', dateCol: 'date' }, req.params.id)));

  // Payroll by rate: earned (dihadi + OT) − advances − kharchi − paid = balance.
  R.get('/payroll', ['owner', 'accountant', 'manager', 'munshi'], async (req, ctx) => {
    const from = String(req.query.from || today().slice(0, 8) + '01'); const to = String(req.query.to || today());
    if (!isIsoDate(from) || !isIsoDate(to)) throw bad('Date galat hai');
    const params = [from, to];
    let sw = siteSql(ctx, 'x.site_id', params);
    if (req.query.site_id) { assertSite(ctx, req.query.site_id); params.push(Number(req.query.site_id)); sw += ` AND x.site_id = $${params.length}`; }
    const att = await many(`SELECT x.employee_id, x.status, x.ot_hours, x.amount FROM attendance x WHERE x.date BETWEEN $1 AND $2 ${sw}`, params);
    const adv = await many(`SELECT x.employee_id, x.kind, x.amount FROM advances x WHERE x.date BETWEEN $1 AND $2 ${sw}`, params);
    const pay = await many(`SELECT x.employee_id, x.amount FROM labour_payments x WHERE x.date BETWEEN $1 AND $2 ${sw}`, params);
    const ids = [...new Set([...att, ...adv, ...pay].map((x) => x.employee_id))];
    const emps = await many('SELECT id, name, type, dihadi_rate, phone FROM employees WHERE id = ANY($1::int[]) ORDER BY name', [ids]);
    const rows = emps.map((e) => ({
      employee_id: e.id, name: e.name, type: e.type, dihadi_rate: e.dihadi_rate, phone: e.phone,
      ...computePayroll({ attendance: att.filter((a) => a.employee_id === e.id), advances: adv.filter((a) => a.employee_id === e.id), payments: pay.filter((p) => p.employee_id === e.id) }),
    }));
    const totals = computePayroll({ attendance: att, advances: adv, payments: pay });
    return { from, to, rows, totals };
  });

  return router;
}
