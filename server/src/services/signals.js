// Deterministic "signals" from the database. Used by the alerts screen, site health score and automation rules.
import { many, one } from '../db.js';
import { today, addDays, istTime } from '../lib/dates.js';
import { siteTotals } from './finance.js';
import { lowStockBySite } from './stock.js';
import { siteHealth, stageDelayDays, suggestLabour } from '../lib/calc/health.js';
import { dbRoot } from '../db.js';
import { sub, round } from '../lib/money.js';

const db = dbRoot;

export async function lateArrivals({ days = 30, minLate = 15, minCount = 1, siteId = null } = {}) {
  const p = [addDays(today(), -days + 1), minLate, minCount];
  let w = '';
  if (siteId) { p.push(siteId); w = ` AND a.site_id=$4`; }
  return many(`SELECT e.id AS employee_id, e.name AS employee, COUNT(*)::int AS count, MAX(a.date) AS last_date, ROUND(AVG(a.late_minutes)) AS avg_late, MAX(s.name) AS site
                 FROM attendance a JOIN employees e ON e.id=a.employee_id JOIN sites s ON s.id=a.site_id
                WHERE a.date >= $1 AND a.late_minutes >= $2 ${w} GROUP BY e.id HAVING COUNT(*) >= $3 ORDER BY count DESC`, p);
}

export async function absentStreaks({ days = 3 } = {}) {
  // Labour who were regular (present in the 14 days before) but have no present mark in the last `days` days.
  const t = today();
  return many(`SELECT e.id AS employee_id, e.name AS employee, s.name AS site, MAX(a.date) AS last_present
                 FROM employees e JOIN attendance a ON a.employee_id=e.id AND a.status <> 'A' JOIN sites s ON s.id=a.site_id
                WHERE e.active AND a.date >= $1
                GROUP BY e.id, e.name, s.name HAVING MAX(a.date) < $2`, [addDays(t, -14 - days), addDays(t, -days + 1)]);
}

export async function paymentsDue({ party = 'vendor', days = 30 } = {}) {
  const cutoff = addDays(today(), -days);
  if (party === 'client') {
    return many(`SELECT b.id, b.bill_no AS ref, s.name AS site, s.client_name AS party, b.date, b.net_receivable - COALESCE((SELECT SUM(amount) FROM client_receipts WHERE ra_bill_id=b.id),0) AS amount
                   FROM ra_bills b JOIN sites s ON s.id=b.site_id WHERE b.status IN ('raised','partly_paid') AND b.date <= $1`, [cutoff]).then((r) => r.filter((x) => Number(x.amount) > 0));
  }
  if (party === 'contractor') {
    return many(`SELECT c.id, c.name AS party, MIN(b.date) AS date, SUM(b.net) - COALESCE((SELECT SUM(amount) FROM contractor_payments WHERE contractor_id=c.id),0) AS amount
                   FROM contractors c JOIN contractor_bills b ON b.contractor_id=c.id GROUP BY c.id HAVING MIN(b.date) <= $1`, [cutoff]).then((r) => r.filter((x) => Number(x.amount) > 0));
  }
  return many(`SELECT g.id, g.grn_no AS ref, v.name AS party, s.name AS site, g.date, g.total - COALESCE((SELECT SUM(amount) FROM vendor_payments WHERE grn_id=g.id),0) AS amount
                 FROM grns g JOIN vendors v ON v.id=g.vendor_id JOIN sites s ON s.id=g.site_id WHERE g.payment_status <> 'paid' AND g.date <= $1`, [cutoff]).then((r) => r.filter((x) => Number(x.amount) > 0));
}

export async function highAdvances({ amount = 5000 } = {}) {
  const rows = await many(`SELECT e.id AS employee_id, e.name AS employee,
      COALESCE((SELECT SUM(amount) FROM advances WHERE employee_id=e.id),0) AS adv,
      COALESCE((SELECT SUM(amount) FROM attendance WHERE employee_id=e.id),0) AS earned,
      COALESCE((SELECT SUM(amount) FROM labour_payments WHERE employee_id=e.id),0) AS paid
    FROM employees e WHERE e.active`);
  // Outstanding advance = advances taken beyond (earned − paid). Positive → worker owes company.
  return rows.map((r) => ({ ...r, outstanding: round(sub(r.adv, sub(r.earned, r.paid))) })).filter((r) => r.outstanding >= amount);
}

export async function stageDelays({ days = 1 } = {}) {
  const st = await many(`SELECT st.*, s.name AS site FROM site_stages st JOIN sites s ON s.id=st.site_id WHERE s.status='running' AND st.planned_end IS NOT NULL`);
  return st.map((x) => ({ ...x, delay_days: stageDelayDays(x, today()) })).filter((x) => x.delay_days >= days);
}

export async function missingEntries({ date = today(), kinds = ['attendance', 'dpr'] } = {}) {
  const sites = await many(`SELECT id, name FROM sites WHERE status='running' AND NOT is_warehouse`);
  const out = [];
  for (const s of sites) {
    const miss = [];
    if (kinds.includes('attendance') && !(await one('SELECT 1 FROM attendance WHERE site_id=$1 AND date=$2 LIMIT 1', [s.id, date]))) miss.push('हाज़िरी');
    if (kinds.includes('dpr') && !(await one('SELECT 1 FROM dprs WHERE site_id=$1 AND date=$2', [s.id, date]))) miss.push('DPR');
    if (kinds.includes('measurement') && !(await one('SELECT 1 FROM measurements WHERE site_id=$1 AND date=$2 LIMIT 1', [s.id, date]))) miss.push('नाप');
    if (miss.length) out.push({ site_id: s.id, site: s.name, date, missing: miss.join(', ') });
  }
  return out;
}

export async function budgetOverruns({ marginPct = 10 } = {}) {
  const totals = await siteTotals(db, {});
  const prog = await many(`SELECT site_id, AVG(progress_pct) p FROM site_stages GROUP BY site_id`);
  const P = Object.fromEntries(prog.map((x) => [x.site_id, Number(x.p)]));
  return Object.values(totals).filter((t) => t.budget > 0 && t.budget_used_pct !== null && t.budget_used_pct > (P[t.site_id] || 0) + marginPct)
    .map((t) => ({ site_id: t.site_id, site: t.site_name, used_pct: t.budget_used_pct, progress_pct: Math.round(P[t.site_id] || 0), cost: t.total_cost, budget: t.budget }));
}

export async function expenseSpikes({ amount = 20000, date = today() } = {}) {
  return many(`SELECT e.site_id, s.name AS site, SUM(e.amount) AS amount FROM expenses e JOIN sites s ON s.id=e.site_id WHERE e.date=$1 GROUP BY e.site_id, s.name HAVING SUM(e.amount) >= $2`, [date, amount]);
}

export async function lowManpower({ min = 5, date = today() } = {}) {
  return many(`SELECT s.id AS site_id, s.name AS site, COUNT(a.id) FILTER (WHERE a.status <> 'A')::int AS count FROM sites s LEFT JOIN attendance a ON a.site_id=s.id AND a.date=$1 WHERE s.status='running' AND NOT s.is_warehouse GROUP BY s.id HAVING COUNT(a.id) FILTER (WHERE a.status <> 'A') < $2`, [date, min]);
}

/** Per-site health score using deterministic penalties. */
export async function healthScores(siteIds = null) {
  const totals = await siteTotals(db, { siteIds });
  const t = today();
  const out = [];
  for (const s of Object.values(totals)) {
    const stages = await many('SELECT * FROM site_stages WHERE site_id=$1', [s.site_id]);
    const progress = stages.length ? stages.reduce((a, x) => a + Number(x.progress_pct), 0) / stages.length : 0;
    const delay = stages.reduce((a, x) => Math.max(a, stageDelayDays(x, t)), 0);
    const days = await many(`SELECT DISTINCT date FROM attendance WHERE site_id=$1 AND date BETWEEN $2 AND $3`, [s.site_id, addDays(t, -6), t]);
    const missing = Math.max(0, 7 - days.length - 1); // Sunday off allowance
    const overdue = (await paymentsDue({ party: 'client', days: 30 })).filter((b) => b.site === s.site_name).reduce((a, b) => a + Number(b.amount), 0);
    const low = (await lowStockBySite(db, [s.site_id])).length;
    out.push({ site_id: s.site_id, site: s.site_name, progress_pct: Math.round(progress), ...siteHealth({ budget: s.budget, cost: s.total_cost, progressPct: progress, delayDays: delay, missingDays: missing, overdueAmount: overdue, contractValue: s.contract_value, lowStockCount: low }) });
  }
  return out;
}

/** Next-day labour suggestion per running site & active stage, from last 14 days output. */
export async function labourSuggestions(siteIds = null) {
  const t = today();
  const sites = await many(`SELECT * FROM sites WHERE status='running' AND NOT is_warehouse ${siteIds ? 'AND id = ANY($1::int[])' : ''}`, siteIds ? [siteIds] : []);
  const out = [];
  for (const s of sites) {
    const rows = await many(`
      SELECT m.work_type, m.unit, SUM(m.qty) AS qty, COUNT(DISTINCT m.date) AS days,
             SUM(COALESCE(array_length(m.team,1),0) + CASE WHEN m.mistri_id IS NULL THEN 0 ELSE 1 END) AS heads,
             SUM(CASE WHEN m.mistri_id IS NULL THEN 0 ELSE 1 END) AS mistris
        FROM measurements m WHERE m.site_id=$1 AND m.date >= $2 AND m.contractor_id IS NULL GROUP BY m.work_type, m.unit`, [s.id, addDays(t, -14)]);
    for (const r of rows) {
      if (!(Number(r.heads) > 0)) continue;
      const avg = Number(r.qty) / Number(r.heads);
      const boq = await one(`SELECT SUM(b.qty) AS total, SUM(COALESCE((SELECT SUM(qty) FROM measurements WHERE boq_item_id=b.id),0)) AS done FROM boq_items b WHERE b.site_id=$1 AND b.unit=$2 AND (b.stage=$3 OR b.description ILIKE '%'||$3||'%')`, [s.id, r.unit, r.work_type]);
      const remaining = boq?.total ? Number(boq.total) - Number(boq.done) : Number(r.qty) / Number(r.days) * 6;
      const stage = await one(`SELECT planned_end FROM site_stages WHERE site_id=$1 AND stage=$2`, [s.id, r.work_type]);
      const daysLeft = stage?.planned_end ? Math.max(1, Math.round((new Date(stage.planned_end) - new Date(t)) / 86400000)) : 6;
      const helpersPerMistri = Number(r.mistris) > 0 ? (Number(r.heads) - Number(r.mistris)) / Number(r.mistris) : 1;
      const sug = suggestLabour({ remainingQty: remaining, daysLeft, avgOutputPerManday: avg, helpersPerMistri });
      if (sug) out.push({ site_id: s.id, site: s.name, work_type: r.work_type, unit: r.unit, avg_output_per_head: round(avg, 2), remaining_qty: round(remaining, 2), days_left: daysLeft, ...sug });
    }
  }
  return out;
}

export const nowHHMM = () => istTime();
