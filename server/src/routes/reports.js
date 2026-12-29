// Reports: daily / weekly / monthly / custom date range. Every report exports to JSON, CSV, Excel, PDF.
import express from 'express';
import { r, ALL, FIN } from '../lib/route.js';
import { many, dbRoot } from '../db.js';
import { periodRange, isIsoDate, today } from '../lib/dates.js';
import { bad, forbidden } from '../lib/errors.js';
import { assertSite } from '../middleware/auth.js';
import { sendReport } from '../services/exporter.js';
import { add, sum } from '../lib/money.js';
import { computePayroll } from '../lib/calc/payroll.js';
import { dailyPnl, groupPnl, perWorkerPnl } from '../lib/calc/pnl.js';
import { siteTotals, vendorDues, contractorDues, clientDues } from '../services/finance.js';
import { gstRows, parties, cashBook } from '../services/trade.js';
import { gstSummary } from '../lib/calc/gst.js';
import { audit } from '../lib/audit.js';

const C = (key, label, extra = {}) => ({ key, label, ...extra });
const M = (key, label) => C(key, label, { money: true });

function scope(ctx, q, col = 'site_id', params = []) {
  let w = '';
  if (q.site_id) { assertSite(ctx, q.site_id); params.push(Number(q.site_id)); w += ` AND ${col}=$${params.length}`; }
  else if (ctx.sites !== null) { params.push(ctx.sites); w += ` AND ${col} = ANY($${params.length}::int[])`; }
  return w;
}

async function bookReport(account, q) {
  const b = await cashBook(dbRoot, { account, from: q.from, to: q.to });
  const rows = [{ type: 'Opening balance', balance: b.opening }, ...b.rows];
  return { columns: [C('date', 'Date'), C('type', 'Type'), C('party', 'Party'), C('note', 'Note'), C('mode', 'Mode'), M('money_in', 'Aaya'), M('money_out', 'Gaya'), M('balance', 'Balance')], rows, totals: { money_in: sum(b.rows, 'money_in'), money_out: sum(b.rows, 'money_out'), balance: b.closing } };
}

export const REPORTS = {
  attendance: {
    title: 'Hazri Register (Attendance)', roles: ALL,
    async build(ctx, q) {
      const p = [q.from, q.to]; const w = scope(ctx, q, 'a.site_id', p);
      const rows = await many(`SELECT a.date, s.name AS site, e.name, e.type, a.status, a.ot_hours, a.rate, a.amount, a.late_minutes, a.source, to_char(a.in_time AT TIME ZONE 'Asia/Kolkata','HH24:MI') AS in_time, to_char(a.out_time AT TIME ZONE 'Asia/Kolkata','HH24:MI') AS out_time FROM attendance a JOIN employees e ON e.id=a.employee_id JOIN sites s ON s.id=a.site_id WHERE a.date BETWEEN $1 AND $2 ${w} ORDER BY a.date, s.name, e.name`, p);
      return { columns: [C('date', 'Date'), C('site', 'Site'), C('name', 'Naam'), C('type', 'Type'), C('status', 'P/H/A'), C('in_time', 'In'), C('out_time', 'Out'), C('late_minutes', 'Late (min)'), C('ot_hours', 'OT hr'), M('rate', 'Dihadi'), M('amount', 'Amount'), C('source', 'Source')], rows, totals: { amount: sum(rows, 'amount') } };
    },
  },
  payroll: {
    title: 'Payroll (Dihadi hisaab)', roles: ['owner', 'accountant', 'manager', 'munshi'],
    async build(ctx, q) {
      const p = [q.from, q.to]; const w = scope(ctx, q, 'x.site_id', p);
      const att = await many(`SELECT x.employee_id, x.status, x.ot_hours, x.amount FROM attendance x WHERE x.date BETWEEN $1 AND $2 ${w}`, p);
      const adv = await many(`SELECT x.employee_id, x.kind, x.amount FROM advances x WHERE x.date BETWEEN $1 AND $2 ${w}`, p);
      const pay = await many(`SELECT x.employee_id, x.amount FROM labour_payments x WHERE x.date BETWEEN $1 AND $2 ${w}`, p);
      const emps = await many('SELECT id, name, type, dihadi_rate FROM employees WHERE id = ANY($1::int[]) ORDER BY name', [[...new Set([...att, ...adv, ...pay].map((x) => x.employee_id))]]);
      const rows = emps.map((e) => ({ name: e.name, type: e.type, dihadi_rate: e.dihadi_rate, ...computePayroll({ attendance: att.filter((a) => a.employee_id === e.id), advances: adv.filter((a) => a.employee_id === e.id), payments: pay.filter((x) => x.employee_id === e.id) }) }));
      const t = computePayroll({ attendance: att, advances: adv, payments: pay });
      return { columns: [C('name', 'Naam'), C('type', 'Type'), M('dihadi_rate', 'Rate'), C('days_full', 'Poora din'), C('days_half', 'Aadha din'), C('mandays', 'Mandays'), C('ot_hours', 'OT hr'), M('earned', 'Kamaai'), M('advance', 'Advance'), M('kharchi', 'Kharchi'), M('paid', 'Diya'), M('balance', 'Baki')], rows, totals: { mandays: t.mandays, earned: t.earned, advance: t.advance, kharchi: t.kharchi, paid: t.paid, balance: t.balance } };
    },
  },
  pnl: {
    title: 'Labour Profit / Loss', roles: ALL,
    async build(ctx, q) {
      const p = [q.from, q.to]; const w = scope(ctx, q, 'x.site_id', p);
      const attendance = await many(`SELECT x.employee_id, x.date, x.status, x.amount, e.name, e.type FROM attendance x JOIN employees e ON e.id=x.employee_id WHERE x.date BETWEEN $1 AND $2 ${w}`, p);
      const measurements = await many(`SELECT x.id, x.date, x.work_type, x.qty, x.unit, x.rate, x.amount, x.mistri_id, x.team FROM measurements x WHERE x.contractor_id IS NULL AND x.date BETWEEN $1 AND $2 ${w}`, p);
      const res = dailyPnl({ attendance, measurements });
      const names = Object.fromEntries((await many('SELECT id, name FROM employees')).map((e) => [e.id, e.name]));
      const by = q.group || 'work_type';
      let rows;
      if (by === 'worker') rows = perWorkerPnl(res, attendance).map((x) => ({ key: x.name, entries: '', qty: Object.entries(x.qty_by_unit).map(([u, v]) => `${v} ${u}`).join(', '), mandays: x.days, value: x.value, cost: x.cost, profit: x.profit, avg_output_per_manday: Object.entries(x.avg_output_per_day).map(([u, v]) => `${v} ${u}`).join(', ') }));
      else rows = groupPnl(res.items, by === 'mistri' ? (i) => i.mistri_id : by === 'date' ? (i) => i.date : (i) => i.work_type).map((g) => ({ ...g, key: by === 'mistri' ? names[g.key] || '-' : g.key, qty: `${g.qty} ${g.unit}` }));
      rows.push({ key: '(bina naap ki dihadi)', cost: res.unallocated_cost, value: 0, profit: -res.unallocated_cost });
      return { columns: [C('key', by === 'mistri' ? 'Mistri' : by === 'worker' ? 'Worker' : by === 'date' ? 'Date' : 'Kaam'), C('entries', 'Entries'), C('qty', 'Qty'), C('mandays', 'Mandays'), M('value', 'Kaam ki keemat'), M('cost', 'Labour kharcha'), M('profit', 'Fayda / Nuksaan'), C('avg_output_per_manday', 'Avg output / manday')], rows, totals: { value: res.work_value, cost: res.labour_cost, profit: res.profit } };
    },
  },
  measurements: {
    title: 'Naap (Measurements)', roles: ALL,
    async build(ctx, q) {
      const p = [q.from, q.to]; const w = scope(ctx, q, 'm.site_id', p);
      const rows = await many(`SELECT m.date, s.name AS site, m.work_type, m.stage, m.qty, m.unit, m.rate, m.amount, e.name AS mistri, c.name AS contractor, m.note FROM measurements m JOIN sites s ON s.id=m.site_id LEFT JOIN employees e ON e.id=m.mistri_id LEFT JOIN contractors c ON c.id=m.contractor_id WHERE m.date BETWEEN $1 AND $2 ${w} ORDER BY m.date, s.name`, p);
      return { columns: [C('date', 'Date'), C('site', 'Site'), C('work_type', 'Kaam'), C('stage', 'Stage'), C('qty', 'Qty'), C('unit', 'Unit'), M('rate', 'Rate'), M('amount', 'Amount'), C('mistri', 'Mistri'), C('contractor', 'Thekedar'), C('note', 'Note')], rows, totals: { amount: sum(rows, 'amount') } };
    },
  },
  expenses: {
    title: 'Kharcha (Expenses)', roles: ALL,
    async build(ctx, q) {
      const p = [q.from, q.to]; const w = scope(ctx, q, 'x.site_id', p);
      const rows = await many(`SELECT x.date, s.name AS site, x.category, x.description, x.paid_to, x.mode, x.status, x.amount, CASE WHEN x.photo_id IS NULL THEN '' ELSE 'Yes' END AS bill_photo FROM expenses x JOIN sites s ON s.id=x.site_id WHERE x.date BETWEEN $1 AND $2 ${w} ORDER BY x.date`, p);
      return { columns: [C('date', 'Date'), C('site', 'Site'), C('category', 'Head'), C('description', 'Detail'), C('paid_to', 'Kisko'), C('mode', 'Mode'), C('status', 'Status'), C('bill_photo', 'Bill photo'), M('amount', 'Amount')], rows, totals: { amount: sum(rows, 'amount') } };
    },
  },
  stock: {
    title: 'Stock (Site-wise)', roles: ALL,
    async build(ctx, q) {
      const p = [q.to]; const w = scope(ctx, q, 's.site_id', p);
      const rows = await many(`SELECT si.name AS site, m.name AS material, m.unit, SUM(CASE WHEN s.qty>0 THEN s.qty ELSE 0 END) AS inward, SUM(CASE WHEN s.qty<0 THEN -s.qty ELSE 0 END) AS outward, SUM(s.qty) AS balance, m.min_stock FROM stock_moves s JOIN materials m ON m.id=s.material_id JOIN sites si ON si.id=s.site_id WHERE s.date <= $1 ${w} GROUP BY si.name, m.name, m.unit, m.min_stock ORDER BY si.name, m.name`, p);
      return { columns: [C('site', 'Site'), C('material', 'Material'), C('unit', 'Unit'), C('inward', 'Aaya'), C('outward', 'Gaya / Laga'), C('balance', 'Bacha'), C('min_stock', 'Min')], rows };
    },
  },
  material_in: {
    title: 'Maal Aaya (GRN)', roles: ALL,
    async build(ctx, q) {
      const p = [q.from, q.to]; const w = scope(ctx, q, 'g.site_id', p);
      const rows = await many(`SELECT g.date, g.grn_no, s.name AS site, v.name AS vendor, g.challan_no, g.bill_no, m.name AS material, gi.qty, m.unit, gi.rate, gi.amount, gi.gst_amount FROM grn_items gi JOIN grns g ON g.id=gi.grn_id JOIN materials m ON m.id=gi.material_id JOIN sites s ON s.id=g.site_id LEFT JOIN vendors v ON v.id=g.vendor_id WHERE g.date BETWEEN $1 AND $2 ${w} ORDER BY g.date, g.grn_no`, p);
      return { columns: [C('date', 'Date'), C('grn_no', 'GRN'), C('site', 'Site'), C('vendor', 'Vendor'), C('challan_no', 'Challan'), C('bill_no', 'Bill'), C('material', 'Material'), C('qty', 'Qty'), C('unit', 'Unit'), M('rate', 'Rate'), M('amount', 'Amount'), M('gst_amount', 'GST')], rows, totals: { amount: sum(rows, 'amount'), gst_amount: sum(rows, 'gst_amount') } };
    },
  },
  consumption: {
    title: 'Maal Kharch (Consumption)', roles: ALL,
    async build(ctx, q) {
      const p = [q.from, q.to]; const w = scope(ctx, q, 's.site_id', p);
      const rows = await many(`SELECT s.date, si.name AS site, m.name AS material, -s.qty AS qty, m.unit, s.stage, s.rate, ROUND(-s.qty * s.rate, 2) AS value, s.note FROM stock_moves s JOIN materials m ON m.id=s.material_id JOIN sites si ON si.id=s.site_id WHERE s.kind='consume' AND s.date BETWEEN $1 AND $2 ${w} ORDER BY s.date`, p);
      return { columns: [C('date', 'Date'), C('site', 'Site'), C('material', 'Material'), C('qty', 'Qty'), C('unit', 'Unit'), C('stage', 'Stage'), M('rate', 'Avg rate'), M('value', 'Value'), C('note', 'Note')], rows, totals: { value: sum(rows, 'value') } };
    },
  },
  site_finance: {
    title: 'Site P&L (Overall)', roles: FIN,
    async build(ctx, q) {
      const t = await siteTotals(dbRoot, { from: q.from, to: q.to, siteIds: q.site_id ? [Number(q.site_id)] : null });
      const rows = Object.values(t);
      const cols = ['billed', 'received', 'receivable', 'labour', 'material', 'contractor', 'expenses', 'total_cost', 'profit'];
      return { columns: [C('site_name', 'Site'), M('budget', 'Budget'), M('billed', 'Bill kiya'), M('received', 'Mila'), M('receivable', 'Lena baki'), M('labour', 'Labour'), M('material', 'Maal'), M('contractor', 'Thekedar'), M('expenses', 'Kharche'), M('total_cost', 'Kul lagat'), M('profit', 'Fayda'), C('budget_used_pct', 'Budget %')], rows, totals: Object.fromEntries(cols.map((c) => [c, sum(rows, c)])) };
    },
  },
  vendor_dues: { title: 'Vendor Dues', roles: FIN, async build() { const rows = await vendorDues(dbRoot); return { columns: [C('name', 'Vendor'), C('gstin', 'GSTIN'), C('phone', 'Phone'), M('billed', 'Bill'), M('paid', 'Diya'), M('due', 'Baki'), C('oldest', 'Sabse purana')], rows, totals: { billed: sum(rows, 'billed'), paid: sum(rows, 'paid'), due: sum(rows, 'due') } }; } },
  contractor_dues: { title: 'Thekedar Dues', roles: ['owner', 'accountant', 'manager'], async build(ctx) { const rows = await contractorDues(dbRoot, ctx.sites); return { columns: [C('name', 'Thekedar'), C('trade', 'Kaam'), M('unbilled_work', 'Bina bill kaam'), M('billed', 'Bill'), M('paid', 'Diya'), M('due', 'Baki')], rows, totals: { billed: sum(rows, 'billed'), paid: sum(rows, 'paid'), due: sum(rows, 'due') } }; } },
  client_bills: { title: 'Client RA Bills', roles: FIN, async build() { const rows = await clientDues(dbRoot, null); return { columns: [C('bill_no', 'Bill no'), C('date', 'Date'), C('site_name', 'Site'), M('net_receivable', 'Net'), M('received', 'Mila'), M('due', 'Baki'), C('age_days', 'Din')], rows, totals: { net_receivable: sum(rows, 'net_receivable'), received: sum(rows, 'received'), due: sum(rows, 'due') } }; } },
  gst: {
    title: 'GST Summary', roles: FIN,
    async build(ctx, q) {
      const g = await gstRows(dbRoot, q.from, q.to);
      const sales = g.sales.map((x) => ({ ...x, type: x.doc, ref: x.bill_no, party: x.client_name || x.site_name, gstin: x.client_gstin }));
      const purchases = g.purchases.map((x) => ({ ...x, type: x.doc, ref: x.bill_no || x.grn_no, party: x.vendor_name }));
      const s = gstSummary({ sales, purchases });
      const rows = [...sales, ...purchases, { type: 'NET GST PAYABLE (Output − Input)', total: s.net_payable }];
      return { columns: [C('type', 'Type'), C('date', 'Date'), C('ref', 'Ref'), C('party', 'Party'), C('gstin', 'GSTIN'), M('taxable', 'Taxable'), M('cgst', 'CGST'), M('sgst', 'SGST'), M('igst', 'IGST'), M('total', 'Total')], rows, summary: s };
    },
  },
  sale: {
    title: 'Sale Register', roles: FIN,
    async build(ctx, q) {
      const rows = (await gstRows(dbRoot, q.from, q.to)).sales.map((x) => ({ ...x, party: x.client_name || x.site_name, gst: add(x.cgst, x.sgst, x.igst) }));
      return { columns: [C('date', 'Date'), C('doc', 'Type'), C('bill_no', 'Bill no'), C('party', 'Party'), C('client_gstin', 'GSTIN'), C('site_name', 'Site'), M('taxable', 'Taxable'), M('gst', 'GST'), M('total', 'Total')], rows, totals: { taxable: sum(rows, 'taxable'), gst: sum(rows, 'gst'), total: sum(rows, 'total') } };
    },
  },
  party_balance: {
    title: 'All Parties Balance', roles: FIN,
    async build() {
      const rows = (await parties(dbRoot)).filter((p) => p.balance !== 0).map((p) => ({ ...p, receive: p.balance > 0 ? p.balance : 0, give: p.balance < 0 ? -p.balance : 0 }));
      return { columns: [C('name', 'Party'), C('type', 'Type'), C('phone', 'Phone'), C('gstin', 'GSTIN'), M('receive', 'Lena'), M('give', 'Dena')], rows, totals: { receive: sum(rows, 'receive'), give: sum(rows, 'give') } };
    },
  },
  day_book: {
    title: 'Day Book (All Transactions)', roles: FIN,
    async build(ctx, q) {
      const g = await gstRows(dbRoot, q.from, q.to);
      const cash = (await cashBook(dbRoot, { account: 'cash', from: q.from, to: q.to })).rows, bank = (await cashBook(dbRoot, { account: 'bank', from: q.from, to: q.to })).rows;
      const rows = [...g.sales.map((x) => ({ date: x.date, type: x.doc, ref: x.bill_no, party: x.client_name || x.site_name, total: x.total })), ...g.purchases.map((x) => ({ date: x.date, type: x.doc, ref: x.bill_no || x.grn_no, party: x.vendor_name, total: x.total })),
        ...[...cash, ...bank].map((x) => ({ date: x.date, type: x.type, ref: x.note, party: x.party, money_in: x.money_in, money_out: x.money_out }))].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      return { columns: [C('date', 'Date'), C('type', 'Type'), C('ref', 'Ref / Note'), C('party', 'Party'), M('total', 'Bill total'), M('money_in', 'Money in'), M('money_out', 'Money out')], rows, totals: { money_in: sum(rows, 'money_in'), money_out: sum(rows, 'money_out') } };
    },
  },
  profit_loss: {
    title: 'Profit & Loss (Business)', roles: FIN,
    async build(ctx, q) {
      const p = [q.from, q.to];
      const g = await gstRows(dbRoot, q.from, q.to);
      const v = async (sql, a = p) => Number((await many(sql, a))[0].v);
      const stockAt = (op, d) => v(`SELECT ROUND(COALESCE(SUM(s.qty*m.last_rate),0),2) v FROM stock_moves s JOIN materials m ON m.id=s.material_id WHERE s.date ${op} $1`, [d]);
      const [open, close, labour, contractor, expenses, ro] = await Promise.all([stockAt('<', q.from), stockAt('<=', q.to),
        v('SELECT COALESCE(SUM(amount),0) v FROM attendance WHERE date BETWEEN $1 AND $2'), v('SELECT COALESCE(SUM(net),0) v FROM contractor_bills WHERE date BETWEEN $1 AND $2'), v('SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE date BETWEEN $1 AND $2'),
        v(`SELECT COALESCE(SUM(CASE kind WHEN 'invoice' THEN round_off WHEN 'credit_note' THEN -round_off WHEN 'debit_note' THEN round_off END),0) v FROM trade_docs WHERE status<>'cancelled' AND date BETWEEN $1 AND $2`)]);
      const sale = sum(g.sales, 'taxable'), purchase = sum(g.purchases, 'taxable');
      const rows = [['Sale (without GST, less returns)', sale], ['Closing stock (at last purchase rate)', close], ['Round off', ro], ['Less: Opening stock', -open], ['Less: Purchase (without GST, less returns)', -purchase], ['Less: Labour wages', -labour], ['Less: Contractor bills', -contractor], ['Less: Expenses', -expenses]].map(([item, amount]) => ({ item, amount }));
      return { columns: [C('item', 'Particulars'), M('amount', 'Amount')], rows, totals: { amount: sum(rows, 'amount') } };
    },
  },
  cash_book: { title: 'Cash Book', roles: FIN, build: (ctx, q) => bookReport('cash', q) },
  bank_book: { title: 'Bank Book', roles: FIN, build: (ctx, q) => bookReport('bank', q) },
  dpr: {
    title: 'DPR List', roles: ALL,
    async build(ctx, q) {
      const p = [q.from, q.to]; const w = scope(ctx, q, 'd.site_id', p);
      const rows = await many(`SELECT d.date, s.name AS site, d.stage, d.progress_pct, d.weather, d.work_done, d.issues, d.next_plan FROM dprs d JOIN sites s ON s.id=d.site_id WHERE d.date BETWEEN $1 AND $2 ${w} ORDER BY d.date DESC`, p);
      return { columns: [C('date', 'Date'), C('site', 'Site'), C('stage', 'Stage'), C('progress_pct', '%'), C('weather', 'Mausam'), C('work_done', 'Kaam'), C('issues', 'Dikkat'), C('next_plan', 'Kal ka plan')], rows };
    },
  },
  tools: { title: 'Tools Register', roles: ALL, async build() { const rows = await many(`SELECT t.code, t.name, t.category, s.name AS site, e.name AS issued_to, t.status, t.value FROM tools t LEFT JOIN sites s ON s.id=t.site_id LEFT JOIN employees e ON e.id=t.issued_to ORDER BY t.code`); return { columns: [C('code', 'Code'), C('name', 'Naam'), C('category', 'Type'), C('site', 'Site'), C('issued_to', 'Kiske paas'), C('status', 'Status'), M('value', 'Value')], rows }; } },
  audit: {
    title: 'Audit Log', roles: ['owner'],
    async build(ctx, q) {
      const rows = await many(`SELECT to_char(at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS') AS at, user_name, source, action, entity, entity_id, old_value, new_value FROM audit_log WHERE (at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2 ORDER BY id DESC LIMIT 20000`, [q.from, q.to]);
      return { columns: [C('at', 'Time'), C('user_name', 'Kisne'), C('source', 'Source'), C('action', 'Kya'), C('entity', 'Table'), C('entity_id', 'ID'), C('old_value', 'Purana'), C('new_value', 'Naya')], rows };
    },
  },
};

export function resolvePeriod(q) {
  const ref = q.date && isIsoDate(String(q.date)) ? String(q.date) : today();
  if (q.period && q.period !== 'custom') return periodRange(q.period, ref);
  const from = String(q.from || ref), to = String(q.to || ref);
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) throw bad('Date range galat hai');
  return { from, to };
}

export function reportsRouter() {
  const router = express.Router();
  const R = r(router);
  R.get('/', ALL, async (req, ctx) => Object.entries(REPORTS).filter(([, v]) => v.roles.includes(ctx.user.role)).map(([k, v]) => ({ name: k, title: v.title })));
  R.get('/:name', ALL, async (req, ctx, res) => {
    const rep = REPORTS[req.params.name];
    if (!rep) throw bad('Report nahi mila');
    if (!rep.roles.includes(ctx.user.role)) throw forbidden();
    const { from, to } = resolvePeriod(req.query);
    const out = await rep.build(ctx, { ...req.query, from, to });
    const fmt = ['csv', 'xlsx', 'pdf'].includes(req.query.format) ? req.query.format : 'json';
    if (fmt !== 'json') await audit(dbRoot, ctx, { action: 'export', entity: `report:${req.params.name}`, value: { from, to, format: fmt, site_id: req.query.site_id || null } });
    return sendReport(res, fmt, { name: req.params.name, title: rep.title, subtitle: `${from} to ${to}${req.query.site_id ? '' : ''}`, from, to, ...out });
  });
  return router;
}

export { add };
