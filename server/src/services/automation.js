// "If this, then that" rules. Owner builds them on a simple screen; stored as JSON (trigger + params + actions).
// Triggers read deterministic signals; actions send WhatsApp, create in-app alerts or reminders.
// Every run is recorded (automation_runs) and audited with source = 'automation'. Cooldown prevents repeats.
import { many, one, q, dbRoot } from '../db.js';
import * as S from './signals.js';
import { audit, systemCtx } from '../lib/audit.js';
import { sendWhatsApp } from './whatsapp.js';
import { createAlert } from './alerts.js';
import { lowStockBySite } from './stock.js';
import { today, istTime, addDays } from '../lib/dates.js';
import { bus } from './events.js';
import { z, parse } from '../lib/validate.js';
import { sub } from '../lib/money.js';

/** Trigger catalogue — label (Hinglish), params with defaults, and the evaluator returning matches. */
export const TRIGGERS = {
  late_arrival: {
    label: 'Worker baar-baar late aaye', module: 'Attendance',
    params: { count: 10, days: 30, min_late_minutes: 15 },
    vars: ['employee', 'count', 'days', 'site'],
    run: async (p) => (await S.lateArrivals({ days: p.days, minLate: p.min_late_minutes, minCount: p.count })).map((r) => ({ key: `emp:${r.employee_id}`, vars: { ...r, days: p.days } })),
  },
  absent_streak: {
    label: 'Worker lagatar gair-haazir', module: 'Attendance', params: { days: 3 }, vars: ['employee', 'site', 'last_present', 'days'],
    run: async (p) => (await S.absentStreaks({ days: p.days })).map((r) => ({ key: `emp:${r.employee_id}:${r.last_present}`, vars: { ...r, days: p.days } })),
  },
  low_manpower: {
    label: 'Site par labour kam (aaj)', module: 'Attendance', params: { min: 5, after_time: '11:00' }, vars: ['site', 'count', 'min'],
    run: async (p) => (istTime() < p.after_time ? [] : (await S.lowManpower({ min: p.min })).map((r) => ({ key: `site:${r.site_id}:${today()}`, vars: { ...r, min: p.min } }))),
  },
  low_stock: {
    label: 'Maal kam ho gaya', module: 'Material', params: {}, vars: ['site', 'material', 'balance', 'unit', 'min_stock'],
    run: async () => (await lowStockBySite(dbRoot, null)).map((r) => ({ key: `stock:${r.site_id}:${r.material_id}`, vars: { site: r.site_name, site_id: r.site_id, material: r.name, balance: r.balance, unit: r.unit, min_stock: r.min_stock, suggested_qty: r.suggested_qty } })),
  },
  payment_due: {
    label: 'Payment baki (purana)', module: 'Accounts', params: { party: 'vendor', days: 30 }, vars: ['party', 'amount', 'ref', 'date', 'site'],
    run: async (p) => (await S.paymentsDue({ party: p.party, days: p.days })).map((r) => ({ key: `${p.party}:${r.id}`, vars: r })),
  },
  advance_high: {
    label: 'Worker ka advance zyada', module: 'Labour', params: { amount: 5000 }, vars: ['employee', 'outstanding'],
    run: async (p) => (await S.highAdvances({ amount: p.amount })).map((r) => ({ key: `adv:${r.employee_id}`, vars: r })),
  },
  budget_overrun: {
    label: 'Kharcha budget se aage', module: 'Sites', params: { margin_pct: 10 }, vars: ['site', 'used_pct', 'progress_pct'],
    run: async (p) => (await S.budgetOverruns({ marginPct: p.margin_pct })).map((r) => ({ key: `budget:${r.site_id}`, vars: r })),
  },
  stage_delay: {
    label: 'Kaam deri se chal raha', module: 'Sites', params: { days: 3 }, vars: ['site', 'stage', 'delay_days'],
    run: async (p) => (await S.stageDelays({ days: p.days })).map((r) => ({ key: `stage:${r.id}`, vars: r })),
  },
  missing_entry: {
    label: 'Aaj ki entry nahi hui', module: 'Daily entry', params: { after_time: '19:00', kinds: ['attendance', 'dpr'] }, vars: ['site', 'missing', 'date'],
    run: async (p) => (istTime() < p.after_time ? [] : (await S.missingEntries({ kinds: p.kinds })).map((r) => ({ key: `miss:${r.site_id}:${r.date}`, vars: r }))),
  },
  expense_spike: {
    label: 'Ek din mein zyada kharcha', module: 'Expenses', params: { amount: 20000 }, vars: ['site', 'amount'],
    run: async (p) => (await S.expenseSpikes({ amount: p.amount })).map((r) => ({ key: `exp:${r.site_id}:${today()}`, vars: r })),
  },
  daily_report: {
    label: 'Roz ka report (time par)', module: 'Reports', params: { at_time: '20:00' }, vars: ['date', 'summary'],
    run: async (p) => (istTime() < p.at_time ? [] : [{ key: `daily:${today()}`, vars: { date: today(), summary: await dailySummaryText() } }]),
  },
};

export const ACTION_TYPES = ['whatsapp', 'alert', 'reminder'];

const actionSchema = z.object({
  type: z.enum(ACTION_TYPES),
  to: z.string().trim().max(80).optional(),          // whatsapp: 'owner' | contact name | phone
  message: z.string().trim().max(1000).optional(),
  severity: z.enum(['info', 'warning', 'critical']).optional(),
  hours: z.coerce.number().min(0).max(720).optional(),
});
export const ruleSchema = z.object({
  name: z.string().trim().min(3).max(100),
  enabled: z.boolean().optional(),
  trigger: z.enum(Object.keys(TRIGGERS)),
  params: z.record(z.string(), z.any()).optional(),
  actions: z.array(actionSchema).min(1, 'Kam se kam ek action').max(5),
  cooldown_hours: z.coerce.number().int().min(0).max(24 * 60).optional(),
});

/** Fill {placeholders} from match vars. Unknown placeholders stay visible so the owner can fix the template. */
export function renderTemplate(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

function mergedParams(rule) {
  const def = TRIGGERS[rule.trigger];
  return { ...(def?.params || {}), ...(rule.params || {}) };
}

/** Evaluate one rule now. Returns { matches, fired }. `dryRun` evaluates without acting. */
export async function runRule(rule, { dryRun = false, sender } = {}) {
  const def = TRIGGERS[rule.trigger];
  if (!def) return { matches: 0, fired: [] };
  const matches = await def.run(mergedParams(rule));
  const fired = [];
  for (const m of matches) {
    if (!dryRun) {
      const recent = await one(`SELECT 1 FROM automation_runs WHERE rule_id=$1 AND match_key=$2 AND at > now() - ($3 || ' hours')::interval`, [rule.id, m.key, String(rule.cooldown_hours ?? 24)]);
      if (recent) continue;
      if (rule.cooldown_hours === 0) {
        const ever = await one('SELECT 1 FROM automation_runs WHERE rule_id=$1 AND match_key=$2', [rule.id, m.key]);
        if (ever) continue;
      }
    }
    const results = [];
    for (const a of rule.actions) {
      const text = renderTemplate(a.message || defaultMessage(rule, def), m.vars);
      if (dryRun) { results.push({ type: a.type, to: a.to, text }); continue; }
      if (a.type === 'whatsapp') results.push({ type: 'whatsapp', ...(await (sender || sendWhatsApp)({ to: a.to || 'owner', body: text, source: 'automation', rule_id: rule.id })) });
      else if (a.type === 'alert') results.push({ type: 'alert', id: await createAlert({ type: `rule:${rule.trigger}`, severity: a.severity || 'warning', message: text, site_id: m.vars.site_id ?? null, dedupe_key: `rule:${rule.id}:${m.key}:${today()}`, data: m.vars }) });
      else if (a.type === 'reminder') {
        const rr = await one(`INSERT INTO reminders (title, due_at, site_id, source) VALUES ($1, now() + ($2 || ' hours')::interval, $3, 'automation') RETURNING id`, [text.slice(0, 300), String(a.hours ?? 0), m.vars.site_id ?? null]);
        results.push({ type: 'reminder', id: rr.id });
      }
    }
    if (!dryRun) {
      await q('INSERT INTO automation_runs (rule_id, match_key, result) VALUES ($1,$2,$3)', [rule.id, m.key, JSON.stringify({ vars: m.vars, results })]);
      await audit(dbRoot, systemCtx('automation', `Rule: ${rule.name}`), { action: 'send', entity: 'automation_rules', entity_id: rule.id, value: { key: m.key, results } });
    }
    fired.push({ key: m.key, vars: m.vars, results });
  }
  if (!dryRun) await q('UPDATE automation_rules SET last_run_at=now() WHERE id=$1', [rule.id]);
  return { matches: matches.length, fired };
}

function defaultMessage(rule, def) {
  return `PBD Alert: ${rule.name} — ` + def.vars.map((v) => `${v}: {${v}}`).join(', ');
}

let running = false;
export async function runAllRules(opts = {}) {
  if (running) return { skipped: true };
  running = true;
  try {
    const rules = await many('SELECT * FROM automation_rules WHERE enabled ORDER BY id');
    const out = [];
    for (const r of rules) {
      try { out.push({ rule: r.id, ...(await runRule(r, opts)) }); } catch (e) { console.error('[automation]', r.name, e.message); out.push({ rule: r.id, error: e.message }); }
    }
    return out;
  } finally { running = false; }
}

/** Event hooks: re-check relevant rules right away (e.g. late arrival after attendance is saved). */
export function attachEventTriggers() {
  const map = { 'attendance.created': ['late_arrival'], 'attendance.updated': ['late_arrival'], 'stock.moved': ['low_stock'], 'expenses.created': ['expense_spike'] };
  bus.on('*', async (type) => {
    const triggers = map[type];
    if (!triggers) return;
    const rules = await many('SELECT * FROM automation_rules WHERE enabled AND trigger = ANY($1::text[])', [triggers]).catch(() => []);
    for (const r of rules) runRule(r).catch((e) => console.error('[automation:event]', e.message));
  });
}

export async function dailySummaryText(date = today()) {
  const rows = await many(`
    SELECT s.name,
      (SELECT COUNT(*) FROM attendance a WHERE a.site_id=s.id AND a.date=$1 AND a.status<>'A') AS labour,
      (SELECT COALESCE(SUM(amount),0) FROM attendance a WHERE a.site_id=s.id AND a.date=$1) AS dihadi,
      (SELECT COALESCE(SUM(amount),0) FROM measurements m WHERE m.site_id=s.id AND m.date=$1 AND m.contractor_id IS NULL) AS work_value,
      (SELECT COALESCE(SUM(amount),0) FROM expenses e WHERE e.site_id=s.id AND e.date=$1) AS kharcha
    FROM sites s WHERE s.status='running' AND NOT s.is_warehouse ORDER BY s.name`, [date]);
  const fmt = (n) => Number(n).toLocaleString('en-IN');
  return `PBD Construction — ${date}\n` + rows.map((r) => `${r.name}: labour ${r.labour}, dihadi ₹${fmt(r.dihadi)}, kaam ₹${fmt(r.work_value)}, ${sub(r.work_value, r.dihadi) >= 0 ? 'fayda' : 'nuksaan'} ₹${fmt(Math.abs(sub(r.work_value, r.dihadi)))}, kharcha ₹${fmt(r.kharcha)}`).join('\n');
}

/** Ready-made rules shipped with the system (owner can edit/disable). */
export const BUILTIN_RULES = [
  { name: 'लेबर 30 दिन में 10 बार देर से आए तो मालिक को WhatsApp', trigger: 'late_arrival', params: { count: 10, days: 30, min_late_minutes: 15 }, cooldown_hours: 24 * 7, actions: [{"type": "whatsapp", "to": "owner", "message": "PBD: {employee} पिछले {days} दिन में {count} बार देर से आया ({site})।"}, {"type": "alert", "severity": "warning", "message": "{employee}: {days} दिन में {count} बार देर से आया"}] },
  { name: 'माल कम होने पर सूचना + WhatsApp', trigger: 'low_stock', cooldown_hours: 24, actions: [{"type": "alert", "severity": "warning", "message": "{site}: {material} सिर्फ़ {balance} {unit} बचा (कम से कम {min_stock})। मँगाएँ: {suggested_qty} {unit}"}, {"type": "whatsapp", "to": "owner", "message": "PBD: {site} पर {material} कम है — {balance} {unit} बचा।"}] },
  { name: 'शाम 7 बजे तक हाज़िरी / DPR नहीं भरी', trigger: 'missing_entry', params: { after_time: '19:00', kinds: ['attendance', 'dpr'] }, cooldown_hours: 20, actions: [{"type": "alert", "severity": "warning", "message": "{site}: आज {missing} नहीं भरी गई"}, {"type": "whatsapp", "to": "owner", "message": "PBD: {site} पर आज ({date}) {missing} नहीं भरी गई।"}] },
  { name: 'Vendor का भुगतान 30 दिन से बाकी', trigger: 'payment_due', params: { party: 'vendor', days: 30 }, cooldown_hours: 24 * 7, actions: [{"type": "alert", "severity": "info", "message": "Vendor {party} को ₹{amount} देना बाकी ({ref}, {date})"}, {"type": "reminder", "hours": 0, "message": "{party} को ₹{amount} का भुगतान करना है"}] },
  { name: 'Client का RA Bill 30 दिन से बाकी', trigger: 'payment_due', params: { party: 'client', days: 30 }, cooldown_hours: 24 * 7, actions: [{"type": "whatsapp", "to": "owner", "message": "PBD: {site} का Bill {ref} ({date}) — ₹{amount} अभी तक नहीं आया।"}, {"type": "alert", "severity": "warning", "message": "Client Bill {ref}: ₹{amount} आना बाकी"}] },
  { name: 'लेबर पर ₹5000 से ज़्यादा एडवांस', trigger: 'advance_high', params: { amount: 5000 }, cooldown_hours: 24 * 7, actions: [{"type": "alert", "severity": "warning", "message": "{employee} पर ₹{outstanding} एडवांस बाकी"}] },
  { name: 'Site का खर्चा काम से 10% आगे', trigger: 'budget_overrun', params: { margin_pct: 10 }, cooldown_hours: 24 * 3, actions: [{"type": "whatsapp", "to": "owner", "message": "PBD: {site} में बजट का {used_pct}% खर्च, पर काम सिर्फ़ {progress_pct}%।"}, {"type": "alert", "severity": "critical", "message": "{site}: बजट का {used_pct}% खर्च, काम सिर्फ़ {progress_pct}%"}] },
  { name: 'काम 3 दिन से ज़्यादा देरी से', trigger: 'stage_delay', params: { days: 3 }, cooldown_hours: 24 * 3, actions: [{"type": "alert", "severity": "warning", "message": "{site}: {stage} का काम {delay_days} दिन देरी से"}] },
  { name: 'लेबर 3 दिन से नहीं आया', trigger: 'absent_streak', params: { days: 3 }, cooldown_hours: 24 * 3, actions: [{"type": "alert", "severity": "info", "message": "{employee} ({site}) {last_present} के बाद नहीं आया"}] },
  { name: 'एक दिन में ₹20,000 से ज़्यादा खर्चा', trigger: 'expense_spike', params: { amount: 20000 }, cooldown_hours: 20, actions: [{"type": "whatsapp", "to": "owner", "message": "PBD: {site} पर आज ₹{amount} खर्चा हुआ।"}] },
  { name: 'रात 8 बजे रोज़ की रिपोर्ट WhatsApp पर', trigger: 'daily_report', params: { at_time: '20:00' }, cooldown_hours: 20, enabled: false, actions: [{"type": "whatsapp", "to": "owner", "message": "{summary}"}] },
];

export async function installBuiltinRules() {
  const n = await one('SELECT COUNT(*)::int AS n FROM automation_rules WHERE builtin');
  if (n.n > 0) return 0;
  for (const r of BUILTIN_RULES) {
    await q(`INSERT INTO automation_rules (name, enabled, trigger, params, actions, cooldown_hours, builtin) VALUES ($1,$2,$3,$4,$5,$6,true)`,
      [r.name, r.enabled ?? true, r.trigger, JSON.stringify(r.params || {}), JSON.stringify(r.actions), r.cooldown_hours ?? 24]);
  }
  return BUILTIN_RULES.length;
}

export { parse, addDays };
