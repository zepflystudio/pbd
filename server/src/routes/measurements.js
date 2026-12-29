import express from 'express';
import { crudRouter } from '../lib/crud.js';
import { r, ALL } from '../lib/route.js';
import { z, zId, zDate, zOptText, checkRate, getLimits } from '../lib/validate.js';
import { many, dbRoot } from '../db.js';
import { CALCULATORS, calculate } from '../lib/calc/calculators.js';
import { mul, add, sub } from '../lib/money.js';
import { dailyPnl, groupPnl, perWorkerPnl } from '../lib/calc/pnl.js';
import { assertSite, siteSql } from '../middleware/auth.js';
import { bad } from '../lib/errors.js';
import { today, isIsoDate } from '../lib/dates.js';

export const WORK_TYPES = ['khudai', 'pcc', 'rcc', 'chinai', 'plaster', 'shuttering', 'tiles', 'flooring', 'plumbing', 'electrical', 'painting', 'steel', 'other'];
export const MEAS_UNITS = ['sqft', 'sqm', 'cft', 'cum', 'rft', 'rmt', 'nos', 'kg', 'ton'];

const measSchema = z.object({
  site_id: zId, date: zDate,
  work_type: z.enum(WORK_TYPES), stage: zOptText(40),
  calc_type: z.enum([...Object.keys(CALCULATORS), 'manual']).optional(),
  dims: z.record(z.string(), z.any()).optional(),
  unit_system: z.enum(['ft', 'm']).optional(),
  qty: z.coerce.number().optional(),
  unit: z.enum(MEAS_UNITS).optional(),
  rate: z.coerce.number(),
  mistri_id: z.union([zId, z.null()]).optional(),
  team: z.array(zId).max(50).optional(),
  contractor_id: z.union([zId, z.null()]).optional(),
  boq_item_id: z.union([zId, z.null()]).optional(),
  note: zOptText(300),
});

/** Quantity always recomputed on the server from dimensions (or validated manual qty); amount = qty × rate. */
async function computeMeasurement(db, ctx, d, old) {
  const calc = d.calc_type ?? old?.calc_type ?? 'manual';
  const rate = d.rate ?? old?.rate;
  checkRate(rate);
  if (calc !== 'manual') {
    const dims = d.dims ?? old?.dims ?? {};
    const res = calculate(calc, { dims, unit: d.unit_system || dims._unit || 'ft', out_unit: d.unit || old?.unit, rate });
    d.qty = res.qty; d.unit = res.unit; d.amount = res.amount;
    d.dims = { ...dims, _unit: d.unit_system || dims._unit || 'ft', _materials: res.materials, _steps: res.steps };
  } else {
    const qty = Number(d.qty ?? old?.qty);
    if (!(qty > 0) || qty > getLimits().qty_max) throw bad('Quantity sahi bharein', { field: 'qty' });
    if (!(d.unit ?? old?.unit)) throw bad('Unit chunein', { field: 'unit' });
    d.amount = mul(qty, rate);
  }
  delete d.unit_system;
  d.calc_type = calc;
  if (d.team) d.team = [...new Set(d.team)];
  if (old && (old.contractor_bill_id || old.ra_bill_id)) throw bad('Is naap ka bill ban chuka hai — badal nahi sakte');
}

export const measurementsDef = {
  table: 'measurements', siteCol: 'site_id', dateCol: 'date', schema: measSchema,
  roles: { read: ALL, create: ['owner', 'manager', 'munshi'], update: ['owner', 'manager', 'munshi'], delete: ['owner', 'manager', 'munshi'] },
  list: {
    from: 'measurements t LEFT JOIN employees e ON e.id=t.mistri_id LEFT JOIN contractors c ON c.id=t.contractor_id LEFT JOIN sites s ON s.id=t.site_id',
    select: 't.*, e.name AS mistri_name, c.name AS contractor_name, s.name AS site_name',
    filters: { site_id: 't.site_id', work_type: 't.work_type', contractor_id: 't.contractor_id', mistri_id: 't.mistri_id' },
    order: 't.date DESC, t.id DESC',
  },
  beforeCreate: (db, ctx, d) => computeMeasurement(db, ctx, d, null),
  beforeUpdate: (db, ctx, d, old) => computeMeasurement(db, ctx, d, old),
  async beforeDelete(db, ctx, old) { if (old.contractor_bill_id || old.ra_bill_id) throw bad('Is naap ka bill ban chuka hai — delete nahi kar sakte'); },
};

async function loadPnlData(ctx, { site_id, from, to, mistri_id }) {
  const params = [from, to];
  let w = siteSql(ctx, 'x.site_id', params);
  if (site_id) { assertSite(ctx, site_id); params.push(Number(site_id)); w += ` AND x.site_id=$${params.length}`; }
  const attendance = await many(`SELECT x.employee_id, x.date, x.status, x.amount, x.site_id, e.name, e.type FROM attendance x JOIN employees e ON e.id=x.employee_id WHERE x.date BETWEEN $1 AND $2 ${w}`, params);
  const measurements = await many(`SELECT x.id, x.date, x.site_id, x.work_type, x.qty, x.unit, x.rate, x.amount, x.mistri_id, x.team FROM measurements x WHERE x.contractor_id IS NULL AND x.date BETWEEN $1 AND $2 ${w}`, params);
  return { attendance, measurements };
}

export function measurementsRouter() {
  const router = express.Router();
  const R = r(router);

  R.get('/calculators', ALL, async () => Object.fromEntries(Object.entries(CALCULATORS).map(([k, v]) => [k, { label: v.label, fields: v.fields, units: v.units }])));
  R.post('/calculate', ALL, async (req) => calculate(String(req.body.type), req.body), { status200: true });

  /**
   * Daily / period labour P&L. Work value (qty × rate) − dihadi cost.
   * group: site | work_type | mistri | worker | date
   */
  R.get('/pnl', ALL, async (req, ctx) => {
    const from = String(req.query.from || req.query.date || today()); const to = String(req.query.to || req.query.date || today());
    if (!isIsoDate(from) || !isIsoDate(to)) throw bad('Date galat hai');
    const { attendance, measurements } = await loadPnlData(ctx, { site_id: req.query.site_id, from, to });
    // P&L is computed per site so a worker's wage is only split across work at the site they worked.
    const bySite = new Map();
    for (const a of attendance) { if (!bySite.has(a.site_id)) bySite.set(a.site_id, { attendance: [], measurements: [] }); bySite.get(a.site_id).attendance.push(a); }
    for (const m of measurements) { if (!bySite.has(m.site_id)) bySite.set(m.site_id, { attendance: [], measurements: [] }); bySite.get(m.site_id).measurements.push(m); }
    const sites = await many('SELECT id, name FROM sites');
    const siteName = Object.fromEntries(sites.map((s) => [s.id, s.name]));
    const empName = Object.fromEntries((await many('SELECT id, name, type FROM employees')).map((e) => [e.id, e]));
    const items = []; const siteRows = []; let workers = [];
    for (const [sid, data] of bySite) {
      const p = dailyPnl(data);
      p.items.forEach((i) => { i.site_id = sid; items.push(i); });
      siteRows.push({ key: sid, name: siteName[sid], labour_cost: p.labour_cost, work_value: p.work_value, profit: p.profit, unallocated_cost: p.unallocated_cost });
      workers = workers.concat(perWorkerPnl(p, data.attendance).map((w) => ({ ...w, site_id: sid })));
    }
    const lc = add(...siteRows.map((x) => x.labour_cost)), wv = add(...siteRows.map((x) => x.work_value));
    return {
      from, to,
      total: { labour_cost: lc, work_value: wv, profit: sub(wv, lc) },
      by_site: siteRows,
      by_work_type: groupPnl(items, (i) => i.work_type),
      by_mistri: groupPnl(items, (i) => i.mistri_id).map((g) => ({ ...g, name: empName[g.key]?.name })),
      by_date: groupPnl(items, (i) => i.date),
      by_worker: workers,
      items: items.map((i) => ({ ...i, mistri_name: empName[i.mistri_id]?.name, site_name: siteName[i.site_id] })),
    };
  });

  router.use('/', crudRouter(measurementsDef));
  return router;
}

export { dbRoot };
