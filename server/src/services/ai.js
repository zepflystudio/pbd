// AI assistant. Token-saving design:
//  1. Speech → text happens in the browser (Web Speech API, hi-IN) — free. Server transcription only as fallback.
//  2. Free rule-based parser (lib/nlp.js) handles common commands with zero tokens.
//  3. Only if that fails: one small function-calling request (gpt-5-nano, minimal reasoning, short prompt,
//     role-filtered tools, no database rows sent). Escalates once to gpt-5-mini if the answer is unusable.
//  4. Parsed intents are cached (ai_cache) — repeated phrases cost nothing.
//  5. The AI only picks an intent + raw words. Names/materials are resolved, and every amount/qty/total is
//     computed by the same deterministic server code as the forms. The user always confirms before saving;
//     the client then calls the normal API with X-Source: ai (audited as AI).
import sharp from 'sharp';
import { config } from '../config.js';
import { many, one, q } from '../db.js';
import { sha256 } from '../lib/crypto.js';
import { parseCommand, matchName, MATERIAL_WORDS, translit } from '../lib/nlp.js';
import { attendanceAmount } from '../lib/calc/payroll.js';
import { lineTotals, COMPANY_STATE_CODE } from '../lib/calc/gst.js';
import { calculate, CALCULATORS } from '../lib/calc/calculators.js';
import { dailyPnl } from '../lib/calc/pnl.js';
import { add, sub, mul, round } from '../lib/money.js';
import { today, addDays, periodRange } from '../lib/dates.js';
import { canSite } from '../middleware/auth.js';
import { bad, HttpError } from '../lib/errors.js';
import { WORK_TYPES } from '../routes/measurements.js';
import { EXPENSE_CATEGORIES } from '../routes/tools.js';

export const aiEnabled = () => !!config.openai.apiKey;

const INTENT_ROLES = {
  attendance: ['owner', 'manager', 'munshi'], expense: ['owner', 'manager', 'munshi', 'accountant'], advance: ['owner', 'manager', 'munshi', 'accountant'],
  material_use: ['owner', 'manager', 'munshi'], material_in: ['owner', 'manager', 'munshi', 'accountant'], measurement: ['owner', 'manager', 'munshi'],
  query: ['owner', 'manager', 'munshi', 'accountant'], summary: ['owner', 'manager', 'munshi', 'accountant'], whatsapp: ['owner'],
};

const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// ---------------------------------------------------------------- OpenAI calls
async function usageToday() {
  const r = await one(`SELECT COALESCE(SUM(input_tokens + output_tokens),0)::int t FROM ai_usage WHERE (at AT TIME ZONE 'Asia/Kolkata')::date = $1::date`, [today()]);
  return r.t;
}
async function openai(path, body, { userId, kind }) {
  if (!aiEnabled()) throw new HttpError(503, 'AI band hai (OPENAI_API_KEY nahi hai). Form se entry karein.');
  if ((await usageToday()) > config.openai.dailyTokenBudget) throw new HttpError(429, 'Aaj ka AI limit poora — form se entry karein');
  const res = await fetch(`${config.openai.baseUrl}${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${config.openai.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `AI error: ${j?.error?.message || res.status}`);
  await q('INSERT INTO ai_usage (user_id, model, kind, input_tokens, output_tokens) VALUES ($1,$2,$3,$4,$5)', [userId ?? null, body.model, kind, j.usage?.prompt_tokens ?? 0, j.usage?.completion_tokens ?? 0]);
  return j;
}

const S = (props, required = Object.keys(props)) => ({ type: 'object', properties: props, required, additionalProperties: false });
const str = { type: 'string' }, num = { type: 'number' };
const TOOL_DEFS = {
  attendance: { name: 'attendance', description: 'Mark labour present/half/absent', parameters: S({ workers: { type: 'array', items: S({ name: str, status: { type: 'string', enum: ['P', 'H', 'A'] }, ot_hours: num }) } }) },
  expense: { name: 'expense', description: 'Site expense', parameters: S({ amount: num, category: { type: 'string', enum: EXPENSE_CATEGORIES }, description: str }) },
  advance: { name: 'advance', description: 'Advance or kharchi to a worker', parameters: S({ worker: str, amount: num, kind: { type: 'string', enum: ['advance', 'kharchi'] } }) },
  material_in: { name: 'material_in', description: 'Material received at site', parameters: S({ vendor: str, items: { type: 'array', items: S({ material: str, qty: num, rate: num }) } }) },
  material_use: { name: 'material_use', description: 'Material used/consumed', parameters: S({ material: str, qty: num, stage: str }) },
  measurement: { name: 'measurement', description: 'Work measurement. dims in feet: L,W,H,B,D,T', parameters: S({ work_type: { type: 'string', enum: WORK_TYPES }, calc_type: { type: 'string', enum: Object.keys(CALCULATORS) }, L: num, W: num, H: num, rate: num, mistri: str }) },
  query: { name: 'query', description: 'Question about data', parameters: S({ metric: { type: 'string', enum: ['expense', 'attendance', 'stock', 'pnl', 'dues'] }, period: { type: 'string', enum: ['today', 'yesterday', 'week', 'month', 'all'] }, material: str }) },
  summary: { name: 'summary', description: 'Site summary report', parameters: S({ period: { type: 'string', enum: ['daily', 'weekly'] } }) },
  whatsapp: { name: 'whatsapp', description: 'Send WhatsApp message', parameters: S({ to: str, message: str }) },
  clarify: { name: 'clarify', description: 'Command unclear; ask a short question in Hinglish', parameters: S({ question: str }) },
};

/** One function-calling request. Returns { intent, args } or null. */
async function llmParse(ctx, text) {
  const role = ctx.user.role;
  const tools = Object.entries(TOOL_DEFS).filter(([k]) => k === 'clarify' || INTENT_ROLES[k]?.includes(role)).map(([, f]) => ({ type: 'function', function: { ...f, strict: true } }));
  const key = sha256(`v1|${role}|${text.trim().toLowerCase()}`);
  const cached = await one(`SELECT response FROM ai_cache WHERE hash=$1 AND created_at > now() - interval '30 days'`, [key]);
  if (cached) { await q('INSERT INTO ai_usage (user_id, model, kind, cached) VALUES ($1,$2,$3,true)', [ctx.user.id, 'cache', 'command']); return cached.response; }
  const sys = 'Convert a Hindi/Hinglish construction-site command into exactly one function call. Write names and materials in Roman letters as spoken. Never calculate totals. If unclear, call clarify.';
  for (const model of [config.openai.model, config.openai.smartModel]) {
    const j = await openai('/chat/completions', {
      model, messages: [{ role: 'system', content: sys }, { role: 'user', content: text.slice(0, 500) }],
      tools, tool_choice: 'required', reasoning_effort: 'minimal', max_completion_tokens: 400,
    }, { userId: ctx.user.id, kind: 'command' });
    const call = j.choices?.[0]?.message?.tool_calls?.[0]?.function;
    if (!call) continue;
    try {
      const out = { intent: call.name, args: JSON.parse(call.arguments || '{}') };
      if (out.intent !== 'clarify') await q('INSERT INTO ai_cache (hash, response) VALUES ($1,$2) ON CONFLICT (hash) DO UPDATE SET response=EXCLUDED.response, created_at=now()', [key, JSON.stringify(out)]);
      return out;
    } catch { /* malformed → try bigger model */ }
  }
  return null;
}

// ---------------------------------------------------------------- resolution helpers
async function resolveSite(ctx, siteId) {
  if (siteId && canSite(ctx, siteId)) return one('SELECT id, name, code FROM sites WHERE id=$1', [siteId]);
  const sites = await many(`SELECT id, name, code FROM sites WHERE status='running' AND NOT is_warehouse ${ctx.sites !== null ? 'AND id = ANY($1::int[])' : ''} ORDER BY name`, ctx.sites !== null ? [ctx.sites] : []);
  return sites.length === 1 ? sites[0] : null;
}
async function resolveMaterial(word) {
  const mats = await many('SELECT id, name, unit, last_rate, gst_rate FROM materials WHERE active');
  const key = Object.entries(MATERIAL_WORDS).find(([k, ws]) => k === word || ws.includes(String(word).toLowerCase()))?.[0];
  if (key) { const hit = mats.find((m) => m.name.toLowerCase().includes(key === 'eent' ? 'brick' : key === 'reta' ? 'sand' : key === 'bajri' ? 'aggregate' : key === 'sariya' ? 'steel' : key)); if (hit) return hit; }
  return matchName(translit(word), mats)?.item || null;
}
async function resolveEmployees(names, siteId) {
  const emps = await many(`SELECT id, name, type, dihadi_rate, ot_rate FROM employees WHERE active AND (default_site_id=$1 OR default_site_id IS NULL OR id IN (SELECT employee_id FROM attendance WHERE site_id=$1 AND date > CURRENT_DATE - 30))`, [siteId]);
  return names.map((n) => { const m = matchName(n.name ?? n, emps); return { input: n, match: m && m.score >= 0.65 ? m.item : null, score: m?.score ?? 0 }; });
}

function rangeFor(period) {
  const t = today();
  if (period === 'yesterday') return { from: addDays(t, -1), to: addDays(t, -1), label: 'kal' };
  if (period === 'week') return { from: addDays(t, -6), to: t, label: 'pichhle 7 din' };
  if (period === 'month') return { ...periodRange('monthly', t), to: t, label: 'is mahine' };
  if (period === 'all') return { from: '2000-01-01', to: t, label: 'ab tak' };
  return { from: t, to: t, label: 'aaj' };
}

// ---------------------------------------------------------------- main entry
export async function handleCommand(ctx, { text, site_id, date }) {
  const input = String(text || '').trim();
  if (!input) throw bad('Kuch boliye ya likhiye');
  if (input.length > 500) throw bad('Chhota command boliye');
  let parsed = parseCommand(input);
  let via = 'rules';
  if (!parsed && aiEnabled()) { parsed = await llmParse(ctx, input); via = 'ai'; }
  if (!parsed) return { kind: 'clarify', text: aiEnabled() ? 'Samajh nahi aaya. Thoda saaf boliye — jaise "Ramesh Suresh hazir" ya "chai 200 kharcha".' : 'Samajh nahi aaya. AI band hai — aise boliye: "Ramesh Suresh hazir", "chai 200 kharcha", "cement 10 bag laga", "aaj kitna kharcha hua".', via };
  if (parsed.intent === 'clarify') return { kind: 'clarify', text: parsed.args.question, via };
  if (!INTENT_ROLES[parsed.intent]?.includes(ctx.user.role)) return { kind: 'clarify', text: 'Yeh kaam aapke role mein nahi hai.', via };
  const site = await resolveSite(ctx, site_id);
  const d = date && date <= today() ? date : today();
  const out = await buildDraft(ctx, parsed, { site, date: d });
  return { ...out, via, intent: parsed.intent };
}

async function buildDraft(ctx, { intent, args }, { site, date }) {
  const needSite = () => { if (!site) throw bad('Pehle upar se site chunein'); };
  const warnings = [];
  switch (intent) {
    case 'attendance': {
      needSite();
      const res = await resolveEmployees(args.workers || [], site.id);
      const ok = res.filter((r) => r.match);
      res.filter((r) => !r.match).forEach((r) => warnings.push(`"${r.input.name}" naam ka worker nahi mila`));
      if (!ok.length) return { kind: 'clarify', text: warnings.join('; ') || 'Worker ka naam boliye' };
      const rows = ok.map((r) => ({ employee_id: r.match.id, name: r.match.name, type: r.match.type, status: r.input.status || 'P', ot_hours: Number(r.input.ot_hours) || 0, rate: r.match.dihadi_rate, amount: attendanceAmount({ status: r.input.status || 'P', rate: r.match.dihadi_rate, ot_hours: Number(r.input.ot_hours) || 0, ot_rate: r.match.ot_rate }) }));
      return draft('Hazri', 'POST', '/api/labour/attendance', { site_id: site.id, date, entries: rows.map((r) => ({ employee_id: r.employee_id, status: r.status, ot_hours: r.ot_hours })) },
        { site: site.name, date, rows: rows.map((r) => ({ Naam: r.name, Type: r.type, Hazri: r.status, OT: r.ot_hours, Dihadi: inr(r.amount) })), total: `Kul dihadi ${inr(add(...rows.map((r) => r.amount)))}` }, warnings);
    }
    case 'expense': {
      needSite();
      const amount = round(args.amount, 2);
      if (!(amount > 0)) return { kind: 'clarify', text: 'Kitne rupaye? Amount boliye.' };
      const category = EXPENSE_CATEGORIES.includes(args.category) ? args.category : 'misc';
      return draft('Kharcha', 'POST', '/api/expenses', { site_id: site.id, date, category, amount, description: String(args.description || '').slice(0, 300), status: 'paid', mode: 'cash' },
        { site: site.name, date, rows: [{ Head: category, Detail: args.description || '', Amount: inr(amount) }] }, warnings);
    }
    case 'advance': {
      needSite();
      const [r] = await resolveEmployees([{ name: args.worker }], site.id);
      if (!r?.match) return { kind: 'clarify', text: `"${args.worker}" naam ka worker nahi mila` };
      const amount = round(args.amount, 2);
      return draft(args.kind === 'kharchi' ? 'Kharchi' : 'Advance', 'POST', '/api/labour/advances', { site_id: site.id, employee_id: r.match.id, date, kind: args.kind === 'kharchi' ? 'kharchi' : 'advance', amount },
        { site: site.name, date, rows: [{ Naam: r.match.name, Type: args.kind, Amount: inr(amount) }] }, warnings);
    }
    case 'material_use': {
      needSite();
      const m = await resolveMaterial(args.material);
      if (!m) return { kind: 'clarify', text: `"${args.material}" material nahi mila` };
      const bal = await one('SELECT COALESCE(SUM(qty),0) b FROM stock_moves WHERE site_id=$1 AND material_id=$2', [site.id, m.id]);
      if (Number(bal.b) < Number(args.qty)) warnings.push(`Stock sirf ${bal.b} ${m.unit} hai`);
      return draft('Maal kharch (use)', 'POST', '/api/material/consume', { site_id: site.id, date, material_id: m.id, qty: round(args.qty, 3), stage: args.stage || null },
        { site: site.name, date, rows: [{ Material: m.name, Qty: `${args.qty} ${m.unit}`, 'Bacha (abhi)': `${bal.b} ${m.unit}`, 'Bachega': `${round(sub(bal.b, args.qty), 3)} ${m.unit}` }] }, warnings);
    }
    case 'material_in': {
      needSite();
      const items = [];
      for (const it of args.items || []) {
        const m = await resolveMaterial(it.material);
        if (!m) { warnings.push(`"${it.material}" material nahi mila`); continue; }
        const rate = Number(it.rate) > 0 ? Number(it.rate) : Number(m.last_rate);
        if (!(Number(it.rate) > 0)) warnings.push(`${m.name}: pichhla rate ${inr(rate)} lagaya — check karein`);
        items.push({ material_id: m.id, qty: round(it.qty, 3), rate, gst_rate: Number(m.gst_rate), name: m.name, unit: m.unit });
      }
      if (!items.length) return { kind: 'clarify', text: warnings.join('; ') || 'Kaunsa maal aaya?' };
      const vendors = await many('SELECT id, name FROM vendors WHERE active');
      const v = args.vendor ? matchName(args.vendor, vendors) : null;
      const t = lineTotals(items, { supplierState: COMPANY_STATE_CODE });
      return draft('Maal aaya (GRN)', 'POST', '/api/material/grn', { site_id: site.id, date, vendor_id: v?.score >= 0.65 ? v.item.id : null, items: items.map(({ material_id, qty, rate, gst_rate }) => ({ material_id, qty, rate, gst_rate })) },
        { site: site.name, date, rows: t.lines.map((l) => ({ Material: l.name, Qty: `${l.qty} ${l.unit}`, Rate: inr(l.rate), Amount: inr(l.amount), GST: inr(l.gst_amount) })), total: `Kul ${inr(t.total)}${v?.score >= 0.65 ? ' — ' + v.item.name : ''}` }, warnings);
    }
    case 'measurement': {
      needSite();
      const calc = args.calc_type && CALCULATORS[args.calc_type] ? args.calc_type : 'generic';
      const dims = { L: args.L, W: args.W, H: args.H, B: args.W, D: args.H, T: args.H };
      let res;
      try { res = calculate(calc, { dims, unit: 'ft', rate: args.rate }); } catch (e) { return { kind: 'clarify', text: e.message }; }
      let mistri = null;
      if (args.mistri) { const [r] = await resolveEmployees([{ name: args.mistri }], site.id); mistri = r?.match || null; }
      return draft('Naap (measurement)', 'POST', '/api/measurements', { site_id: site.id, date, work_type: args.work_type || 'other', calc_type: calc, dims, unit_system: 'ft', rate: args.rate, mistri_id: mistri?.id ?? null, team: [] },
        { site: site.name, date, rows: [{ Kaam: args.work_type, Qty: `${res.qty} ${res.unit}`, Rate: inr(res.rate), Amount: inr(res.amount), Mistri: mistri?.name || '-' }], total: res.steps.join(' | ') }, warnings);
    }
    case 'whatsapp':
      return draft('WhatsApp bhejna', 'POST', '/api/whatsapp/send', { to: args.to, body: args.message }, { rows: [{ Kisko: args.to, Message: args.message }] }, warnings);
    case 'query': return { kind: 'answer', ...(await answerQuery(ctx, args, site)) };
    case 'summary': return { kind: 'answer', ...(await siteSummary(ctx, { site, period: args.period || 'daily' })) };
    default: return { kind: 'clarify', text: 'Samajh nahi aaya' };
  }
}

function draft(title, method, endpoint, body, preview, warnings) {
  return { kind: 'action', title, request: { method, endpoint, body }, preview, warnings, needs_confirm: true };
}

// ---------------------------------------------------------------- deterministic answers
async function answerQuery(ctx, { metric, period = 'today', material }, site) {
  const r = rangeFor(period);
  const siteIds = site ? [site.id] : ctx.sites;
  const sp = siteIds ? 'AND site_id = ANY($3::int[])' : '';
  const p = siteIds ? [r.from, r.to, siteIds] : [r.from, r.to];
  const where = site ? site.name : 'sab sites';
  if (metric === 'expense') {
    const ex = await many(`SELECT category, SUM(amount) t FROM expenses WHERE date BETWEEN $1 AND $2 ${sp} GROUP BY category`, p);
    const lab = await one(`SELECT COALESCE(SUM(amount),0) t FROM attendance WHERE date BETWEEN $1 AND $2 ${sp}`, p);
    const mat = await one(`SELECT COALESCE(SUM(subtotal),0) t FROM grns WHERE date BETWEEN $1 AND $2 ${sp}`, p);
    const exT = add(...ex.map((x) => x.t));
    const total = add(exT, lab.t, mat.t);
    return { text: `${where} par ${r.label} kul kharcha ${inr(total)}: dihadi ${inr(lab.t)}, maal ${inr(mat.t)}, baaki kharche ${inr(exT)}.`, data: { rows: [{ Head: 'Dihadi', Amount: inr(lab.t) }, { Head: 'Maal (GRN)', Amount: inr(mat.t) }, ...ex.map((x) => ({ Head: x.category, Amount: inr(x.t) })), { Head: 'KUL', Amount: inr(total) }] } };
  }
  if (metric === 'attendance') {
    const rows = await many(`SELECT e.type, COUNT(*) FILTER (WHERE a.status='P') p, COUNT(*) FILTER (WHERE a.status='H') h FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE a.date BETWEEN $1 AND $2 ${sp.replace('site_id', 'a.site_id')} GROUP BY e.type`, p);
    const n = rows.reduce((s, x) => s + Number(x.p) + Number(x.h) * 0.5, 0);
    return { text: `${where} par ${r.label} ${n} mandays hazri: ${rows.map((x) => `${x.type} ${Number(x.p) + Number(x.h) * 0.5}`).join(', ') || 'koi entry nahi'}.`, data: { rows: rows.map((x) => ({ Type: x.type, Poora: x.p, Aadha: x.h })) } };
  }
  if (metric === 'stock') {
    const m = material ? await resolveMaterial(material) : null;
    const rows = await many(`SELECT si.name site, m.name, m.unit, SUM(s.qty) bal FROM stock_moves s JOIN materials m ON m.id=s.material_id JOIN sites si ON si.id=s.site_id WHERE 1=1 ${siteIds ? 'AND s.site_id = ANY($1::int[])' : ''} ${m ? `AND m.id = ${siteIds ? '$2' : '$1'}` : ''} GROUP BY si.name, m.name, m.unit ORDER BY si.name, m.name`, [...(siteIds ? [siteIds] : []), ...(m ? [m.id] : [])]);
    return { text: rows.length ? rows.slice(0, 8).map((x) => `${x.site}: ${x.name} ${round(x.bal, 2)} ${x.unit}`).join('; ') : 'Stock ki koi entry nahi', data: { rows: rows.map((x) => ({ Site: x.site, Material: x.name, Bacha: `${round(x.bal, 2)} ${x.unit}` })) } };
  }
  if (metric === 'pnl') {
    const att = await many(`SELECT employee_id, date, status, amount FROM attendance WHERE date BETWEEN $1 AND $2 ${sp}`, p);
    const ms = await many(`SELECT id, date, work_type, qty, unit, rate, amount, mistri_id, team FROM measurements WHERE contractor_id IS NULL AND date BETWEEN $1 AND $2 ${sp}`, p);
    const x = dailyPnl({ attendance: att, measurements: ms });
    return { text: `${where} ${r.label}: labour kharcha ${inr(x.labour_cost)}, kaam ki keemat ${inr(x.work_value)} → ${x.profit >= 0 ? 'FAYDA' : 'NUKSAAN'} ${inr(Math.abs(x.profit))}.`, data: { rows: [{ Item: 'Labour kharcha', Amount: inr(x.labour_cost) }, { Item: 'Kaam ki keemat', Amount: inr(x.work_value) }, { Item: x.profit >= 0 ? 'Fayda' : 'Nuksaan', Amount: inr(Math.abs(x.profit)) }] } };
  }
  if (metric === 'dues') {
    if (!['owner', 'accountant'].includes(ctx.user.role)) return { text: 'Payment ki jankari sirf Owner/Accountant ke liye hai.' };
    const v = await one(`SELECT COALESCE((SELECT SUM(total) FROM grns),0) - COALESCE((SELECT SUM(amount) FROM vendor_payments),0) AS v`);
    const c = await one(`SELECT COALESCE((SELECT SUM(net_receivable) FROM ra_bills WHERE status<>'cancelled'),0) - COALESCE((SELECT SUM(amount) FROM client_receipts),0) AS c`);
    const k = await one(`SELECT COALESCE((SELECT SUM(net) FROM contractor_bills),0) - COALESCE((SELECT SUM(amount) FROM contractor_payments),0) AS k`);
    return { text: `Vendors ko dena: ${inr(v.v)}. Thekedar ko dena: ${inr(k.k)}. Client se lena: ${inr(c.c)}.`, data: null };
  }
  return { text: 'Yeh sawal samajh nahi aaya' };
}

/** Daily/weekly site summary. Numbers are computed here; AI (optional) only rewrites the wording. */
export async function siteSummary(ctx, { site, period = 'daily', polish = false }) {
  const r = period === 'weekly' ? rangeFor('week') : rangeFor('today');
  const siteIds = site ? [site.id] : ctx.sites;
  const sp = siteIds ? 'AND site_id = ANY($3::int[])' : '';
  const p = siteIds ? [r.from, r.to, siteIds] : [r.from, r.to];
  const att = await many(`SELECT employee_id, date, status, amount FROM attendance WHERE date BETWEEN $1 AND $2 ${sp}`, p);
  const ms = await many(`SELECT id, date, work_type, qty, unit, rate, amount, mistri_id, team FROM measurements WHERE contractor_id IS NULL AND date BETWEEN $1 AND $2 ${sp}`, p);
  const ex = await one(`SELECT COALESCE(SUM(amount),0) t FROM expenses WHERE date BETWEEN $1 AND $2 ${sp}`, p);
  const grn = await one(`SELECT COALESCE(SUM(total),0) t, COUNT(*) n FROM grns WHERE date BETWEEN $1 AND $2 ${sp}`, p);
  const dprs = await many(`SELECT d.date, s.name, d.work_done, d.issues FROM dprs d JOIN sites s ON s.id=d.site_id WHERE d.date BETWEEN $1 AND $2 ${sp.replace('site_id', 'd.site_id')} ORDER BY d.date DESC LIMIT 7`, p);
  const pnl = dailyPnl({ attendance: att, measurements: ms });
  const mandays = att.reduce((s, a) => s + (a.status === 'P' ? 1 : a.status === 'H' ? 0.5 : 0), 0);
  const byWork = {};
  for (const m of ms) byWork[`${m.work_type} (${m.unit})`] = add(byWork[`${m.work_type} (${m.unit})`] || 0, m.qty);
  const facts = [
    `${site ? site.name : 'Sab sites'} — ${r.label} (${r.from}${r.to !== r.from ? ' se ' + r.to : ''})`,
    `Hazri: ${mandays} mandays, dihadi ${inr(pnl.labour_cost)}`,
    `Kaam: ${Object.entries(byWork).map(([k, v]) => `${k} ${v}`).join(', ') || 'naap nahi bhara'}`,
    `Kaam ki keemat ${inr(pnl.work_value)} → ${pnl.profit >= 0 ? 'fayda' : 'nuksaan'} ${inr(Math.abs(pnl.profit))}`,
    `Maal aaya: ${grn.n} challan, ${inr(grn.t)}; kharche ${inr(ex.t)}`,
    ...dprs.slice(0, 3).map((d) => `DPR ${d.date} ${d.name}: ${String(d.work_done).slice(0, 120)}${d.issues ? ' | dikkat: ' + String(d.issues).slice(0, 80) : ''}`),
  ];
  let text = facts.join('\n');
  if (polish && aiEnabled()) {
    const key = sha256(`sum|${text}`);
    const cached = await one('SELECT response FROM ai_cache WHERE hash=$1', [key]);
    if (cached) text = cached.response.text;
    else {
      try {
        const j = await openai('/chat/completions', { model: config.openai.model, reasoning_effort: 'minimal', max_completion_tokens: 300,
          messages: [{ role: 'system', content: 'Rewrite these site facts as a short Hinglish summary for the owner (max 5 lines). Copy every number exactly; do not add or compute numbers.' }, { role: 'user', content: text }] }, { userId: ctx.user?.id, kind: 'summary' });
        const out = j.choices?.[0]?.message?.content?.trim();
        if (out) { text = out; await q('INSERT INTO ai_cache (hash, response) VALUES ($1,$2) ON CONFLICT DO NOTHING', [key, JSON.stringify({ text })]); }
      } catch { /* fall back to facts */ }
    }
  }
  return { text, facts, data: { labour_cost: pnl.labour_cost, work_value: pnl.work_value, profit: pnl.profit, mandays, expenses: ex.t, material: grn.t } };
}

// ---------------------------------------------------------------- bill / challan reading
const BILL_SCHEMA = {
  name: 'bill', strict: true,
  schema: S({
    date: { type: ['string', 'null'], description: 'YYYY-MM-DD' }, vendor_name: { type: ['string', 'null'] }, vendor_gstin: { type: ['string', 'null'] },
    bill_no: { type: ['string', 'null'] }, challan_no: { type: ['string', 'null'] }, vehicle_no: { type: ['string', 'null'] },
    items: { type: 'array', items: S({ name: str, qty: { type: ['number', 'null'] }, unit: { type: ['string', 'null'] }, rate: { type: ['number', 'null'] }, amount: { type: ['number', 'null'] } }) },
    total: { type: ['number', 'null'] },
  }),
};

/** Read a bill/challan photo → suggestion. Totals recomputed by server; differences are flagged for the human. */
export async function readBill(ctx, buffer) {
  const img = await sharp(buffer).rotate().resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
  const j = await openai('/chat/completions', {
    model: config.openai.visionModel, reasoning_effort: 'minimal', max_completion_tokens: 900,
    response_format: { type: 'json_schema', json_schema: BILL_SCHEMA },
    messages: [{ role: 'system', content: 'Extract fields from this Indian construction material bill or challan. Use null when not visible. Do not guess.' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${img.toString('base64')}`, detail: 'high' } }] }],
  }, { userId: ctx.user.id, kind: 'bill' });
  let read;
  try { read = JSON.parse(j.choices?.[0]?.message?.content || '{}'); } catch { throw bad('Bill padha nahi gaya — saaf photo lein'); }
  const vendors = await many('SELECT id, name, gstin, state_code FROM vendors WHERE active');
  let vendor = read.vendor_gstin ? vendors.find((v) => v.gstin && v.gstin.toUpperCase() === String(read.vendor_gstin).toUpperCase()) : null;
  if (!vendor && read.vendor_name) { const m = matchName(read.vendor_name, vendors); if (m?.score >= 0.65) vendor = m.item; }
  const items = [];
  for (const it of read.items || []) {
    const m = await resolveMaterial(it.name);
    items.push({ read_name: it.name, material_id: m?.id ?? null, material_name: m?.name ?? null, unit: m?.unit ?? it.unit, qty: it.qty, rate: it.rate, gst_rate: m ? Number(m.gst_rate) : 18, read_amount: it.amount, computed_amount: it.qty && it.rate ? mul(it.qty, it.rate) : null });
  }
  const valid = items.filter((i) => i.material_id && i.qty > 0 && i.rate >= 0);
  const totals = valid.length ? lineTotals(valid, { supplierState: vendor?.state_code || COMPANY_STATE_CODE }) : null;
  const warnings = [];
  items.forEach((i) => { if (!i.material_id) warnings.push(`"${i.read_name}" material list mein nahi mila — chunein`); if (i.read_amount && i.computed_amount && Math.abs(i.read_amount - i.computed_amount) > 1) warnings.push(`${i.read_name}: bill par ${i.read_amount}, qty×rate = ${i.computed_amount}`); });
  if (read.total && totals && Math.abs(Number(read.total) - totals.total) > 2) warnings.push(`Bill total ${read.total}, system total ${totals.total} — check karein`);
  if (!vendor && read.vendor_name) warnings.push(`Vendor "${read.vendor_name}" list mein nahi hai`);
  return { read, suggestion: { date: read.date && /^\d{4}-\d{2}-\d{2}$/.test(read.date) && read.date <= today() ? read.date : today(), vendor_id: vendor?.id ?? null, vendor_name: vendor?.name ?? read.vendor_name, bill_no: read.bill_no, challan_no: read.challan_no, vehicle_no: read.vehicle_no, items }, totals, warnings };
}

/** Fallback speech-to-text (only when the browser cannot do it). */
export async function transcribe(ctx, buffer, mime) {
  if (!aiEnabled()) throw new HttpError(503, 'Awaaz se likhne ke liye browser ka mic use karein (AI band hai)');
  if ((await usageToday()) > config.openai.dailyTokenBudget) throw new HttpError(429, 'Aaj ka AI limit poora');
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: mime }), mime.includes('ogg') ? 'a.ogg' : mime.includes('mp4') ? 'a.m4a' : 'a.webm');
  fd.append('model', config.openai.transcribeModel);
  fd.append('language', 'hi');
  const res = await fetch(`${config.openai.baseUrl}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${config.openai.apiKey}` }, body: fd, signal: AbortSignal.timeout(30000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `AI error: ${j?.error?.message || res.status}`);
  await q('INSERT INTO ai_usage (user_id, model, kind, input_tokens, output_tokens) VALUES ($1,$2,$3,$4,$5)', [ctx.user.id, config.openai.transcribeModel, 'transcribe', j.usage?.input_tokens ?? 0, j.usage?.output_tokens ?? 0]);
  return { text: j.text || '' };
}
