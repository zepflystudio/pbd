import express from 'express';
import rateLimit from 'express-rate-limit';
import { r } from '../lib/route.js';
import { tx, many, one } from '../db.js';
import { z, parse } from '../lib/validate.js';
import { evaluateFence, STALE_MINUTES } from '../lib/geo.js';
import { gpsMark } from '../services/attendance.js';
import { systemCtx, audit } from '../lib/audit.js';
import { bad, notFound, forbidden } from '../lib/errors.js';
import { canSite } from '../middleware/auth.js';
import { emit } from '../services/events.js';
import { istDate } from '../lib/dates.js';

const pointsSchema = z.object({
  points: z.array(z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
    t: z.coerce.number().int(),
    lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180),
    acc: z.coerce.number().min(0).max(100000).optional().nullable(),
  })).min(1).max(500),
});

const fenceSites = () => many(`SELECT id, name, lat, lng, radius_m FROM sites WHERE status IN ('running','planning') AND lat IS NOT NULL AND lng IS NOT NULL`);

/** Process GPS fixes in time order; open/close site visits; auto attendance in/out. */
export async function processPoints(employee, points) {
  const sites = await fenceSites();
  const ctx = systemCtx('gps', `GPS: ${employee.name}`);
  return tx(async (db) => {
    await db.q('SELECT id FROM employees WHERE id=$1 FOR UPDATE', [employee.id]);
    const sorted = [...points].sort((a, b) => a.t - b.t);
    let open = await db.one('SELECT * FROM site_visits WHERE employee_id=$1 AND left_at IS NULL ORDER BY entered_at DESC LIMIT 1', [employee.id]);
    const last = await db.one('SELECT at FROM gps_points WHERE employee_id=$1 ORDER BY at DESC LIMIT 1', [employee.id]);
    let state = { site_id: open?.site_id ?? null, outside_count: 0, outside_since: null };
    // Restore exit-confirmation progress from the last stored fixes (outside the fence since...).
    if (open) {
      const prev = await db.many('SELECT at, lat, lng, accuracy FROM gps_points WHERE employee_id=$1 AND at > $2 ORDER BY at DESC LIMIT 3', [employee.id, open.last_seen]);
      if (prev.length) { state.outside_count = prev.length; state.outside_since = prev[prev.length - 1].at; }
    }
    let inserted = 0; const events = [];
    const now = Date.now();
    for (const p of sorted) {
      if (p.t > now + 5 * 60000 || p.t < now - 3 * 86400000) continue; // reject future / >3 days old fixes
      const at = new Date(p.t);
      const ins = await db.one(`INSERT INTO gps_points (employee_id, at, lat, lng, accuracy, client_id) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (employee_id, client_id) DO NOTHING RETURNING id`, [employee.id, at, p.lat, p.lng, p.acc ?? null, p.id]);
      if (!ins) continue; // duplicate from offline retry
      inserted++;
      if (last && at < new Date(last.at)) continue; // late-arriving older fix: store for route, skip state changes
      const res = evaluateFence(state, { lat: p.lat, lng: p.lng, accuracy: p.acc, at }, sites);
      state = res.state;
      if (state.site_id) await db.q('UPDATE gps_points SET site_id=$2 WHERE id=$1', [ins.id, state.site_id]);
      for (const ev of res.events) {
        if (ev.kind === 'out' && open) {
          await db.q(`UPDATE site_visits SET left_at=$2, close_reason='exit' WHERE id=$1`, [open.id, ev.at]);
          await gpsMark(db, ctx, { employee, site_id: open.site_id, at: new Date(ev.at), kind: 'out' });
          events.push({ kind: 'out', site_id: open.site_id, at: ev.at });
          emit('gps.exit', { employee_id: employee.id, site_id: open.site_id, at: ev.at });
          open = null;
        } else if (ev.kind === 'in') {
          open = await db.one(`INSERT INTO site_visits (employee_id, site_id, entered_at, last_seen) VALUES ($1,$2,$3,$3) RETURNING *`, [employee.id, ev.site_id, ev.at]);
          await gpsMark(db, ctx, { employee, site_id: ev.site_id, at: new Date(ev.at), kind: 'in' });
          events.push({ kind: 'in', site_id: ev.site_id, at: ev.at });
          emit('gps.enter', { employee_id: employee.id, site_id: ev.site_id, at: ev.at });
        }
      }
      if (open && state.site_id === open.site_id && state.outside_count === 0) await db.q('UPDATE site_visits SET last_seen=$2 WHERE id=$1 AND last_seen < $2', [open.id, at]);
    }
    return { inserted, events, inside: state.site_id };
  });
}

/** Close visits with no fix for STALE_MINUTES (phone off / tab killed): out time = last fix seen inside. */
export async function closeStaleVisits() {
  const stale = await many(`SELECT v.*, e.name, e.dihadi_rate, e.ot_rate, e.shift_start, e.id AS emp_id FROM site_visits v JOIN employees e ON e.id=v.employee_id WHERE v.left_at IS NULL AND v.last_seen < now() - ($1 || ' minutes')::interval`, [String(STALE_MINUTES)]);
  for (const v of stale) {
    await tx(async (db) => {
      await db.q(`UPDATE site_visits SET left_at=last_seen, close_reason='signal_lost' WHERE id=$1`, [v.id]);
      await gpsMark(db, systemCtx('gps', `GPS: ${v.name}`), { employee: { id: v.emp_id, name: v.name, dihadi_rate: v.dihadi_rate, ot_rate: v.ot_rate, shift_start: v.shift_start }, site_id: v.site_id, at: new Date(v.last_seen), kind: 'out' });
    });
  }
  return stale.length;
}

const trackLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false });

/** Public, token-based endpoints used by the employee's tracking link (no login). */
export function trackPublicRouter() {
  const router = express.Router();
  router.use(trackLimiter);
  const empByToken = async (token) => {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
    return one('SELECT id, name, type, dihadi_rate, ot_rate, shift_start, tracking_enabled, active FROM employees WHERE track_token=$1', [token]);
  };
  router.get('/:token', async (req, res, next) => {
    try {
      const e = await empByToken(req.params.token);
      if (!e || !e.active) return res.status(404).json({ error: 'Link galat hai' });
      const visit = await one('SELECT v.*, s.name AS site_name FROM site_visits v JOIN sites s ON s.id=v.site_id WHERE v.employee_id=$1 AND v.left_at IS NULL', [e.id]);
      res.json({ name: e.name, tracking_enabled: e.tracking_enabled, sites: await fenceSites(), current_visit: visit });
    } catch (err) { next(err); }
  });
  router.post('/:token/points', async (req, res, next) => {
    try {
      const e = await empByToken(req.params.token);
      if (!e || !e.active) return res.status(404).json({ error: 'Link galat hai' });
      if (!e.tracking_enabled) return res.status(403).json({ error: 'Tracking band hai — owner se chalu karwayein' });
      const d = parse(pointsSchema, req.body);
      res.json(await processPoints(e, d.points));
    } catch (err) { next(err); }
  });
  return router;
}

export function trackingRouter() {
  const router = express.Router();
  const R = r(router);
  const ROLES = ['owner', 'manager'];

  R.get('/live', ROLES, async (req, ctx) => {
    const rows = await many(`
      SELECT e.id, e.name, e.type, e.phone, p.at, p.lat, p.lng, p.accuracy,
             v.site_id, s.name AS site_name, v.entered_at
        FROM employees e
        LEFT JOIN LATERAL (SELECT at, lat, lng, accuracy FROM gps_points WHERE employee_id=e.id ORDER BY at DESC LIMIT 1) p ON true
        LEFT JOIN site_visits v ON v.employee_id=e.id AND v.left_at IS NULL
        LEFT JOIN sites s ON s.id=v.site_id
       WHERE e.tracking_enabled AND e.active ORDER BY e.name`);
    return rows.filter((x) => ctx.sites === null || !x.site_id || canSite(ctx, x.site_id));
  });

  R.get('/timeline', ROLES, async (req, ctx) => {
    const emp = Number(req.query.employee_id); const date = String(req.query.date || istDate());
    const e = await one('SELECT id, name, type FROM employees WHERE id=$1', [emp]);
    if (!e) throw notFound();
    const from = new Date(`${date}T00:00:00+05:30`), to = new Date(from.getTime() + 86400000);
    const points = await many('SELECT at, lat, lng, accuracy, site_id FROM gps_points WHERE employee_id=$1 AND at >= $2 AND at < $3 ORDER BY at', [emp, from, to]);
    const visits = await many(`SELECT v.*, s.name AS site_name, EXTRACT(EPOCH FROM (COALESCE(v.left_at, v.last_seen) - v.entered_at))/60 AS minutes FROM site_visits v JOIN sites s ON s.id=v.site_id WHERE v.employee_id=$1 AND v.entered_at < $3 AND COALESCE(v.left_at, now()) >= $2 ORDER BY v.entered_at`, [emp, from, to]);
    if (ctx.sites !== null && visits.some((v) => !canSite(ctx, v.site_id))) throw forbidden('Is vyakti ki dusri site ki jankari aapko nahi dikh sakti');
    // Gaps of > 15 min between fixes are shown so the owner knows tracking was paused (screen off / no network).
    const gaps = [];
    for (let i = 1; i < points.length; i++) {
      const g = (new Date(points[i].at) - new Date(points[i - 1].at)) / 60000;
      if (g > 15) gaps.push({ from: points[i - 1].at, to: points[i].at, minutes: Math.round(g) });
    }
    return { employee: e, date, points, visits, gaps };
  });

  R.get('/sites', ROLES, async () => fenceSites());
  return router;
}

export { audit, bad };
