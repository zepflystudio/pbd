import express from 'express';
import { r, ALL, OWNER, FIN } from '../lib/route.js';
import { tx, many, one } from '../db.js';
import { z, zId, zPlanDate, zOptText, parse } from '../lib/validate.js';
import { createEntity, updateEntity, deleteEntity, crudRouter } from '../lib/crud.js';
import { assertSite, canSite } from '../middleware/auth.js';
import { forbidden, notFound, bad } from '../lib/errors.js';
import { siteTotals } from '../services/finance.js';
import { mul } from '../lib/money.js';
import { stageDelayDays } from '../lib/calc/health.js';
import { today } from '../lib/dates.js';
import { isValidGstin } from '../lib/calc/gst.js';

export const STAGES = ['khudai', 'foundation', 'chinai', 'plaster', 'shuttering', 'plumbing', 'finishing'];

const siteSchema = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9-]+$/, 'Code mein sirf A-Z, 0-9, -'),
  name: z.string().trim().min(2).max(100),
  client_name: zOptText(100), client_gstin: zOptText(15).refine((g) => !g || isValidGstin(g), 'GSTIN galat hai'),
  client_state_code: z.string().regex(/^\d{2}$/).optional(),
  address: zOptText(300),
  lat: z.coerce.number().min(-90).max(90).optional().nullable(),
  lng: z.coerce.number().min(-180).max(180).optional().nullable(),
  radius_m: z.coerce.number().int().min(20).max(5000).optional(),
  budget: z.coerce.number().min(0).max(1e11).optional(),
  contract_value: z.coerce.number().min(0).max(1e11).optional(),
  gst_rate: z.coerce.number().refine((v) => [0, 5, 12, 18, 28].includes(v), 'GST 0/5/12/18/28').optional(),
  start_date: zPlanDate.optional().nullable(), end_date: zPlanDate.optional().nullable(),
  status: z.enum(['planning', 'running', 'on_hold', 'completed']).optional(),
  is_warehouse: z.boolean().optional(),
});
const sitesDef = {
  table: 'sites', entity: 'sites', schema: siteSchema, createdBy: false, touch: true,
  async afterCreate(db, ctx, row) {
    if (row.is_warehouse) return;
    for (const [i, s] of STAGES.entries()) await db.q('INSERT INTO site_stages(site_id, stage, seq) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [row.id, s, i]);
  },
};

const stageSchema = z.object({
  site_id: zId, stage: z.string().trim().min(2).max(40), seq: z.coerce.number().int().min(0).max(100).optional(),
  planned_start: zPlanDate.optional().nullable(), planned_end: zPlanDate.optional().nullable(),
  actual_start: zPlanDate.optional().nullable(), actual_end: zPlanDate.optional().nullable(),
  progress_pct: z.coerce.number().min(0).max(100).optional(), budget: z.coerce.number().min(0).max(1e11).optional(),
});
const stagesDef = {
  table: 'site_stages', entity: 'site_stages', siteCol: 'site_id', schema: stageSchema, createdBy: false,
  roles: { read: ALL, create: ['owner', 'manager'], update: ['owner', 'manager'], delete: OWNER },
  list: { filters: { site_id: 't.site_id' }, order: 't.site_id, t.seq' },
  async beforeUpdate(db, ctx, d) {
    if (ctx.user.role !== 'owner' && (d.budget !== undefined || d.planned_start !== undefined || d.planned_end !== undefined)) throw forbidden('Plan aur budget sirf Owner badal sakte hain');
  },
};

const boqSchema = z.object({
  site_id: zId, code: z.string().trim().min(1).max(20), description: z.string().trim().min(2).max(300),
  stage: zOptText(40), unit: z.string().trim().min(1).max(10),
  qty: z.coerce.number().min(0).max(1e8), rate: z.coerce.number().min(0).max(1e7),
});
const boqDef = {
  table: 'boq_items', entity: 'boq_items', siteCol: 'site_id', schema: boqSchema, createdBy: false,
  roles: { read: ALL, create: FIN, update: FIN, delete: FIN },
  list: { filters: { site_id: 't.site_id' }, order: 't.site_id, t.code',
    select: `t.*, (SELECT json_agg(json_build_object('unit', m.unit, 'qty', m.q)) FROM (SELECT unit, SUM(qty) q FROM measurements WHERE boq_item_id=t.id GROUP BY unit) m) AS done_by_unit` },
  async beforeCreate(db, ctx, d) { d.amount = mul(d.qty, d.rate); },
  async beforeUpdate(db, ctx, d, old) { d.amount = mul(d.qty ?? old.qty, d.rate ?? old.rate); },
};

export function sitesRouter() {
  const router = express.Router();
  router.use('/stages', crudRouter(stagesDef));
  router.use('/boq', crudRouter(boqDef));
  const R = r(router);

  R.get('/', ALL, async (req, ctx) => {
    const params = [];
    let w = 'WHERE 1=1';
    if (ctx.sites !== null) { params.push(ctx.sites); w += ` AND id = ANY($1::int[])`; }
    if (req.query.include_warehouse !== '1') w += ' AND NOT is_warehouse';
    return many(`SELECT * FROM sites ${w} ORDER BY status='running' DESC, name`, params);
  });

  R.get('/all-locations', ALL, async () => many(`SELECT id, name, code, is_warehouse FROM sites ORDER BY is_warehouse DESC, name`));

  R.get('/:id/overview', ALL, async (req, ctx) => {
    const id = Number(req.params.id);
    assertSite(ctx, id);
    const site = await one('SELECT * FROM sites WHERE id=$1', [id]);
    if (!site) throw notFound();
    const stages = await many('SELECT * FROM site_stages WHERE site_id=$1 ORDER BY seq', [id]);
    const t = today();
    const stagesOut = stages.map((s) => {
      const planDays = s.planned_start && s.planned_end ? Math.max(1, (new Date(s.planned_end) - new Date(s.planned_start)) / 86400000) : null;
      const elapsed = s.planned_start ? Math.max(0, (new Date(t) - new Date(s.planned_start)) / 86400000) : 0;
      const planned_pct = planDays ? Math.min(100, Math.round((elapsed / planDays) * 100)) : null;
      return { ...s, planned_pct, delay_days: stageDelayDays(s, t) };
    });
    const showMoney = ['owner', 'accountant'].includes(ctx.user.role);
    const totals = showMoney ? (await siteTotals({ many: (a, b) => many(a, b) }, { siteIds: [id] }))[id] : null;
    const progress = stages.length ? Math.round(stages.reduce((s, x) => s + Number(x.progress_pct), 0) / stages.length) : 0;
    return { site, stages: stagesOut, progress_pct: progress, finance: totals };
  });

  R.post('/', OWNER, (req, ctx) => tx((db) => createEntity(db, ctx, sitesDef, req.body)));
  R.put('/:id', OWNER, (req, ctx) => tx((db) => updateEntity(db, ctx, sitesDef, req.params.id, req.body)));
  R.delete('/:id', OWNER, async (req, ctx) => {
    const used = await one('SELECT (SELECT COUNT(*) FROM attendance WHERE site_id=$1) + (SELECT COUNT(*) FROM stock_moves WHERE site_id=$1) + (SELECT COUNT(*) FROM expenses WHERE site_id=$1) AS n', [req.params.id]);
    if (Number(used.n) > 0) throw bad('Is site par entries hain — delete ki jagah status "completed" karein');
    return tx((db) => deleteEntity(db, ctx, sitesDef, req.params.id));
  });
  return router;
}
