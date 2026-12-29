import { one, many, q } from '../db.js';
import * as S from './signals.js';
import { lowStockBySite } from './stock.js';
import { dbRoot } from '../db.js';
import { today } from '../lib/dates.js';

/** Insert an alert once per dedupe key. Returns id (existing or new). */
export async function createAlert({ type, severity = 'info', site_id = null, message, data = null, dedupe_key = null, for_role = null }) {
  const r = await one(`INSERT INTO alerts (dedupe_key, type, severity, site_id, message, data, for_role) VALUES ($1,$2,$3,$4,$5,$6,$7)
                       ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [dedupe_key, type, severity, site_id, String(message).slice(0, 500), data ? JSON.stringify(data) : null, for_role]);
  if (r) return r.id;
  return (await one('SELECT id FROM alerts WHERE dedupe_key=$1', [dedupe_key]))?.id ?? null;
}

/** System alerts (always on, independent of owner rules). Run by the scheduler every 30 minutes. */
export async function scanAlerts() {
  const t = today();
  let n = 0;
  const add = async (a) => { if (await createAlert(a)) n++; };
  for (const l of await lowStockBySite(dbRoot, null)) await add({ type: 'low_stock', severity: 'warning', site_id: l.site_id, message: `${l.site_name}: ${l.name} कम है — ${l.balance} ${l.unit} बचा (कम से कम ${l.min_stock})। मँगाएँ: ${l.suggested_qty} ${l.unit}`, dedupe_key: `v2:low:${l.site_id}:${l.material_id}:${t}`, data: l });
  for (const s of await S.stageDelays({ days: 1 })) await add({ type: 'delay', severity: s.delay_days > 7 ? 'critical' : 'warning', site_id: s.site_id, message: `${s.site}: ${s.stage} का काम ${s.delay_days} दिन देरी से`, dedupe_key: `v2:delay:${s.id}:${t}` });
  for (const b of await S.budgetOverruns({ marginPct: 10 })) await add({ type: 'cost_overrun', severity: 'critical', site_id: b.site_id, message: `${b.site}: बजट का ${b.used_pct}% खर्च, काम सिर्फ़ ${b.progress_pct}%`, dedupe_key: `v2:budget:${b.site_id}:${t}`, for_role: 'owner' });
  for (const p of await S.paymentsDue({ party: 'vendor', days: 30 })) await add({ type: 'payment_due', severity: 'info', message: `Vendor ${p.party} को ₹${p.amount} देना बाकी (${p.ref}, ${p.date})`, dedupe_key: `v2:vdue:${p.id}:${t.slice(0, 7)}`, for_role: 'accountant' });
  for (const p of await S.paymentsDue({ party: 'client', days: 30 })) await add({ type: 'payment_due', severity: 'warning', message: `Client Bill ${p.ref} (${p.site}): ₹${p.amount} आना बाकी`, dedupe_key: `v2:cdue:${p.id}:${t.slice(0, 7)}`, for_role: 'accountant' });
  for (const a of await S.highAdvances({ amount: 5000 })) await add({ type: 'advance', severity: 'info', message: `${a.employee} पर ₹${a.outstanding} एडवांस बाकी`, dedupe_key: `v2:adv:${a.employee_id}:${t.slice(0, 7)}` });
  const hhmm = S.nowHHMM();
  if (hhmm >= '18:30') for (const m of await S.missingEntries({ kinds: ['attendance', 'dpr'] })) await add({ type: 'missing_entry', severity: 'warning', site_id: m.site_id, message: `${m.site}: आज ${m.missing} नहीं भरी गई`, dedupe_key: `v2:miss:${m.site_id}:${t}` });
  return n;
}

export async function listAlerts(ctx, { unread = false, limit = 200 } = {}) {
  const p = [limit];
  let w = 'WHERE resolved_at IS NULL';
  if (unread) w += ' AND read_at IS NULL';
  if (ctx.sites !== null) { p.push(ctx.sites); w += ` AND (site_id IS NULL OR site_id = ANY($2::int[]))`; }
  if (ctx.user.role !== 'owner') { p.push(ctx.user.role); w += ` AND (for_role IS NULL OR for_role = $${p.length})`; }
  return many(`SELECT a.*, s.name AS site_name FROM alerts a LEFT JOIN sites s ON s.id=a.site_id ${w} ORDER BY a.created_at DESC LIMIT $1`, p);
}

export const markRead = (ids) => q('UPDATE alerts SET read_at=now() WHERE id = ANY($1::bigint[]) AND read_at IS NULL', [ids]);
