import express from 'express';
import { crudRouter } from '../lib/crud.js';
import { r, ALL } from '../lib/route.js';
import { z, zId, zDate, zOptText } from '../lib/validate.js';
import { many, one } from '../db.js';
import { assertSite } from '../middleware/auth.js';
import { dprPdf } from '../services/pdf.js';
import { dailyPnl } from '../lib/calc/pnl.js';
import { bad, notFound } from '../lib/errors.js';
import { isIsoDate, today } from '../lib/dates.js';

const dprDef = {
  table: 'dprs', siteCol: 'site_id', dateCol: 'date', touch: true,
  schema: z.object({
    site_id: zId, date: zDate, weather: zOptText(40), work_done: z.string().trim().min(3, 'Aaj ka kaam likhein').max(3000),
    issues: zOptText(2000), next_plan: zOptText(2000), stage: zOptText(40), progress_pct: z.coerce.number().min(0).max(100).optional().nullable(),
  }),
  roles: { read: ALL, create: ['owner', 'manager', 'munshi'], update: ['owner', 'manager', 'munshi'], delete: ['owner', 'manager'] },
  list: { from: 'dprs t JOIN sites s ON s.id=t.site_id LEFT JOIN users u ON u.id=t.created_by', select: 't.*, s.name AS site_name, u.name AS created_by_name', filters: { site_id: 't.site_id', date: 't.date' }, order: 't.date DESC' },
  async afterCreate(db, ctx, row) {
    // Keep stage progress in step with the DPR when the manager reports it.
    if (row.stage && row.progress_pct !== null && row.progress_pct !== undefined) {
      await db.q(`UPDATE site_stages SET progress_pct=$3::numeric, actual_start=COALESCE(actual_start,$4::date), actual_end=CASE WHEN $3::numeric>=100 THEN COALESCE(actual_end,$4::date) ELSE actual_end END WHERE site_id=$1 AND stage=$2`, [row.site_id, row.stage, row.progress_pct, row.date]);
    }
  },
};
dprDef.afterUpdate = (db, ctx, row) => dprDef.afterCreate(db, ctx, row);

export async function dprData(siteId, date) {
  const site = await one('SELECT * FROM sites WHERE id=$1', [siteId]);
  if (!site) throw notFound('Site nahi mili');
  const dpr = await one('SELECT * FROM dprs WHERE site_id=$1 AND date=$2', [siteId, date]);
  const attendance = await many(`SELECT a.*, e.name, e.type FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE a.site_id=$1 AND a.date=$2`, [siteId, date]);
  const measurements = await many(`SELECT m.*, e.name AS mistri_name, c.name AS contractor_name FROM measurements m LEFT JOIN employees e ON e.id=m.mistri_id LEFT JOIN contractors c ON c.id=m.contractor_id WHERE m.site_id=$1 AND m.date=$2`, [siteId, date]);
  const materials = await many(`SELECT s.kind, s.qty, m.name AS material_name, m.unit FROM stock_moves s JOIN materials m ON m.id=s.material_id WHERE s.site_id=$1 AND s.date=$2 ORDER BY s.id`, [siteId, date]);
  const expenses = await many(`SELECT category, description, amount FROM expenses WHERE site_id=$1 AND date=$2`, [siteId, date]);
  const photos = await many(`SELECT * FROM files WHERE site_id=$1 AND ((entity='dpr' AND entity_id=$3) OR (entity='dpr' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=$2::date)) ORDER BY id`, [siteId, date, dpr?.id ?? 0]);
  const pnl = dailyPnl({ attendance, measurements: measurements.filter((m) => !m.contractor_id) });
  return { site, date, dpr, attendance, measurements, materials, expenses, photos, pnl };
}

export function dprRouter() {
  const router = express.Router();
  const R = r(router);
  /** Auto-generated PDF DPR for a site and day (from DPR notes + attendance + measurements + material + photos). */
  R.get('/pdf', ALL, async (req, ctx, res) => {
    const site = Number(req.query.site_id); const date = String(req.query.date || today());
    assertSite(ctx, site);
    if (!isIsoDate(date)) throw bad('Date galat hai');
    const data = await dprData(site, date);
    if (!['owner', 'accountant'].includes(ctx.user.role)) data.pnl = null;
    dprPdf(res, data);
  });
  R.get('/summary', ALL, async (req, ctx) => {
    const site = Number(req.query.site_id); const date = String(req.query.date || today());
    assertSite(ctx, site);
    const d = await dprData(site, date);
    return { dpr: d.dpr, manpower: d.attendance.filter((a) => a.status !== 'A').length, measurements: d.measurements.length, materials: d.materials, photos: d.photos.map((p) => ({ id: p.id, caption: p.caption })), pnl: d.pnl ? { labour_cost: d.pnl.labour_cost, work_value: d.pnl.work_value, profit: d.pnl.profit } : null };
  });
  router.use('/', crudRouter(dprDef));
  return router;
}
