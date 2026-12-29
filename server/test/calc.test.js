// Unit tests for all deterministic maths: money, payroll, P&L, GST, stock, calculators, health, geofence, NLP, Tally.
import { describe, it, expect } from 'vitest';
import { add, sub, mul, div, pct, round, product, sum, cmp } from '../src/lib/money.js';
import { attendanceAmount, computePayroll, lateMinutes, defaultOtRate } from '../src/lib/calc/payroll.js';
import { dailyPnl, groupPnl, perWorkerPnl, siteFinancials } from '../src/lib/calc/pnl.js';
import { gstSplit, lineTotals, raBillTotals, isValidGstin, gstinCheckChar, gstSummary } from '../src/lib/calc/gst.js';
import { stockBalances, assertCanIssue, weightedAvgRate, lowStock, transferReceiveQty } from '../src/lib/calc/stock.js';
import { calculate, parseLength, convertQty } from '../src/lib/calc/calculators.js';
import { siteHealth, stageDelayDays, suggestLabour } from '../src/lib/calc/health.js';
import { haversineM, evaluateFence } from '../src/lib/geo.js';
import { parseCommand, matchName, translit, normalizeNumbers } from '../src/lib/nlp.js';
import { voucherXml } from '../src/services/tally.js';
import { renderTemplate } from '../src/services/automation.js';

describe('money (exact decimals)', () => {
  it('avoids floating point drift', () => {
    expect(add(0.1, 0.2)).toBe(0.3);
    expect(sum([{ a: 0.1 }, { a: 0.2 }, { a: 0.3 }], 'a')).toBe(0.6);
    expect(mul(1.005, 100)).toBe(100.5);
    expect(mul(19.99, 3)).toBe(59.97);
    expect(sub(1000, 999.99)).toBe(0.01);
  });
  it('rounds half away from zero', () => {
    expect(round(2.345, 2)).toBe(2.35);
    expect(round(-2.345, 2)).toBe(-2.35);
    expect(round('10.004', 2)).toBe(10);
  });
  it('div, pct, product, cmp', () => {
    expect(div(10, 3)).toBe(3.33);
    expect(div(10, 0)).toBe(0);
    expect(pct(10000, 18)).toBe(1800);
    expect(pct(333.33, 9)).toBe(30);
    expect(product([20, 10, 0.75], 3)).toBe(150);
    expect(cmp('5.00', 5)).toBe(0);
    expect(cmp(5.01, 5)).toBe(1);
  });
  it('rejects garbage', () => { expect(() => add('abc')).toThrow(); });
});

describe('payroll', () => {
  it('daily wage by status', () => {
    expect(attendanceAmount({ status: 'P', rate: 1000 })).toBe(1000);
    expect(attendanceAmount({ status: 'H', rate: 1000 })).toBe(500);
    expect(attendanceAmount({ status: 'A', rate: 1000, ot_hours: 3 })).toBe(0);
  });
  it('overtime uses set OT rate or dihadi/8', () => {
    expect(attendanceAmount({ status: 'P', rate: 800, ot_hours: 2, ot_rate: 120 })).toBe(1040);
    expect(defaultOtRate(1000)).toBe(125);
    expect(attendanceAmount({ status: 'P', rate: 1000, ot_hours: 2 })).toBe(1250);
    expect(attendanceAmount({ status: 'H', rate: 600, ot_hours: 1.5, ot_rate: 75 })).toBe(412.5);
  });
  it('late minutes with grace', () => {
    expect(lateMinutes('09:05', '09:00')).toBe(0);
    expect(lateMinutes('09:25', '09:00')).toBe(25);
    expect(lateMinutes('08:50', '09:00')).toBe(0);
  });
  it('payroll balance = earned − advance − kharchi − paid', () => {
    const p = computePayroll({
      attendance: [{ status: 'P', amount: 600 }, { status: 'P', amount: 675, ot_hours: 1 }, { status: 'H', amount: 300 }, { status: 'A', amount: 0 }],
      advances: [{ kind: 'advance', amount: 500 }, { kind: 'kharchi', amount: 200 }, { kind: 'kharchi', amount: 100 }],
      payments: [{ amount: 400 }],
    });
    expect(p).toMatchObject({ days_full: 2, days_half: 1, days_absent: 1, mandays: 2.5, ot_hours: 1, earned: 1575, advance: 500, kharchi: 300, paid: 400, balance: 375 });
  });
  it('invalid status throws', () => { expect(() => attendanceAmount({ status: 'X', rate: 500 })).toThrow(); });
});

describe('daily P&L', () => {
  it('spec example: mistri 1000 + labour 500, 200 sqft plaster × 10 → profit 500', () => {
    const r = dailyPnl({
      attendance: [{ employee_id: 1, date: '2026-01-10', status: 'P', amount: 1000 }, { employee_id: 2, date: '2026-01-10', status: 'P', amount: 500 }],
      measurements: [{ id: 1, date: '2026-01-10', work_type: 'plaster', qty: 200, unit: 'sqft', rate: 10, amount: 2000, mistri_id: 1, team: [2] }],
    });
    expect(r.labour_cost).toBe(1500);
    expect(r.work_value).toBe(2000);
    expect(r.profit).toBe(500);
    expect(r.items[0]).toMatchObject({ cost: 1500, value: 2000, profit: 500, mandays: 2, output_per_manday: 100 });
  });
  it('loss day and unallocated wages', () => {
    const r = dailyPnl({
      attendance: [{ employee_id: 1, date: 'd', status: 'P', amount: 1000 }, { employee_id: 2, date: 'd', status: 'P', amount: 600 }, { employee_id: 3, date: 'd', status: 'H', amount: 300 }],
      measurements: [{ id: 9, date: 'd', work_type: 'chinai', qty: 40, unit: 'cft', rate: 30, amount: 1200, mistri_id: 1, team: [2] }],
    });
    expect(r.profit).toBe(-700);
    expect(r.unallocated_cost).toBe(300);
    expect(r.items[0].profit).toBe(-400);
  });
  it('worker on two measurements: wage split equally', () => {
    const att = [{ employee_id: 1, date: 'd', status: 'P', amount: 900, name: 'M' }, { employee_id: 2, date: 'd', status: 'P', amount: 500, name: 'H' }];
    const ms = [
      { id: 1, date: 'd', work_type: 'plaster', qty: 100, unit: 'sqft', rate: 10, amount: 1000, mistri_id: 1, team: [2] },
      { id: 2, date: 'd', work_type: 'chinai', qty: 20, unit: 'cft', rate: 30, amount: 600, mistri_id: 1, team: [] },
    ];
    const r = dailyPnl({ attendance: att, measurements: ms });
    expect(r.items[0].cost).toBe(950); // 450 + 500
    expect(r.items[1].cost).toBe(450);
    expect(r.profit).toBe(200);
    const byType = groupPnl(r.items, (i) => i.work_type);
    expect(byType.find((g) => g.key === 'plaster')).toMatchObject({ value: 1000, cost: 950, profit: 50, avg_output_per_manday: 66.67 });
    const workers = perWorkerPnl(r, att);
    expect(workers.find((w) => w.employee_id === 1)).toMatchObject({ cost: 900, value: 1100, profit: 200 });
    expect(workers.find((w) => w.employee_id === 2)).toMatchObject({ cost: 500, value: 500, profit: 0 });
  });
  it('absent worker on a team costs nothing', () => {
    const r = dailyPnl({ attendance: [{ employee_id: 1, date: 'd', status: 'A', amount: 0 }], measurements: [{ id: 1, date: 'd', work_type: 'x', qty: 1, unit: 'nos', rate: 100, amount: 100, mistri_id: 1, team: [] }] });
    expect(r.items[0].cost).toBe(0);
    expect(r.items[0].output_per_manday).toBeNull();
  });
  it('site financials', () => {
    expect(siteFinancials({ billed: 100000, received: 60000, labour: 30000, material: 40000, expenses: 5000, contractor: 10000, budget: 200000 }))
      .toMatchObject({ receivable: 40000, total_cost: 85000, profit: 15000, budget_used_pct: 42.5 });
  });
});

describe('GST', () => {
  it('validates GSTIN incl. check digit (company GSTIN)', () => {
    expect(isValidGstin('05DIJPS9240G1ZY')).toBe(true);
    expect(isValidGstin('05DIJPS9240G1ZX')).toBe(false);
    expect(isValidGstin('05DIJPS9240')).toBe(false);
    expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V'); // known valid sample 27AAPFU0939F1ZV
  });
  it('intra-state → CGST + SGST, inter-state → IGST', () => {
    expect(gstSplit(10000, 18)).toMatchObject({ cgst: 900, sgst: 900, igst: 0, total: 11800, intra: true });
    expect(gstSplit(10000, 18, { supplierState: '09' })).toMatchObject({ cgst: 0, sgst: 0, igst: 1800, total: 11800, intra: false });
    expect(gstSplit(1234.5, 5)).toMatchObject({ cgst: 30.86, sgst: 30.86, total: 1296.22 });
    expect(gstSplit(1000, 28)).toMatchObject({ cgst: 140, sgst: 140, gst: 280 });
  });
  it('purchase lines', () => {
    const t = lineTotals([{ qty: 150, rate: 390, gst_rate: 28 }, { qty: 400, rate: 55, gst_rate: 5 }]);
    expect(t.subtotal).toBe(80500);
    expect(t.cgst).toBe(8190 + 550);
    expect(t.total).toBe(80500 + 2 * (8190 + 550));
  });
  it('RA bill: gross, GST, retention, TDS, net', () => {
    const b = raBillTotals({ items: [{ qty: 100, rate: 260 }, { qty: 12.5, rate: 6100 }], gstRate: 18, retentionPct: 5, tdsPct: 2 });
    expect(b.gross).toBe(102250);
    expect(b.cgst).toBe(9202.5);
    expect(b.total).toBe(120655);
    expect(b.retention).toBe(5112.5);
    expect(b.tds).toBe(2045);
    expect(b.net_receivable).toBe(113497.5);
  });
  it('GST summary net payable', () => {
    const s = gstSummary({ sales: [{ cgst: 900, sgst: 900, igst: 0 }], purchases: [{ cgst: 300, sgst: 300, igst: 180 }] });
    expect(s.net_payable).toBe(1020);
  });
});

describe('stock', () => {
  const moves = [{ material_id: 1, qty: 100 }, { material_id: 1, qty: -30.5 }, { material_id: 2, qty: 50 }, { material_id: 1, qty: -0.25 }];
  it('balances', () => { expect(stockBalances(moves)).toEqual({ 1: 69.25, 2: 50 }); });
  it('blocks over-issue and zero qty', () => {
    expect(() => assertCanIssue(10, 11)).toThrow(/Stock kam/);
    expect(() => assertCanIssue(10, 0)).toThrow();
    expect(() => assertCanIssue(10, 10)).not.toThrow();
  });
  it('weighted average rate', () => { expect(weightedAvgRate([{ qty: 100, rate: 380 }, { qty: 50, rate: 400 }, { qty: -20, rate: 0 }])).toBe(386.67); });
  it('low stock with draft qty', () => {
    const l = lowStock([{ id: 1, name: 'Cement', unit: 'bag', min_stock: 80, reorder_qty: 200, last_rate: 390 }, { id: 2, name: 'Sand', unit: 'cft', min_stock: 300, reorder_qty: 0 }], { 1: 50, 2: 100 });
    expect(l).toHaveLength(2);
    expect(l[0].suggested_qty).toBe(200);  // max(200, 160-50=110)
    expect(l[1].suggested_qty).toBe(500);  // 600-100
    expect(lowStock([{ id: 1, min_stock: 10 }], { 1: 10 })).toHaveLength(0);
  });
  it('transfer receive: shortage allowed, excess not', () => {
    expect(transferReceiveQty(100)).toEqual({ received: 100, shortage: 0 });
    expect(transferReceiveQty(100, 97)).toEqual({ received: 97, shortage: 3 });
    expect(() => transferReceiveQty(100, 101)).toThrow();
    expect(() => transferReceiveQty(100, 0)).toThrow();
  });
});

describe('measurement calculators (IS 1200 / site thumb rules)', () => {
  it('parses feet-inches', () => {
    expect(parseLength("10'6\"")).toBe(10.5);
    expect(parseLength('10-6')).toBe(10.5);
    expect(parseLength('12.25')).toBe(12.25);
    expect(parseLength('3', 'm')).toBe(3);
  });
  it('generic sqft / rft / cft', () => {
    const a = calculate('generic', { dims: { L: 20, W: 10 }, out_unit: 'sqft', rate: 10 });
    expect(a.qty).toBeCloseTo(200, 2);
    expect(a.amount).toBe(mul(a.qty, 10));
    expect(calculate('generic', { dims: { L: 25 }, out_unit: 'rft', rate: 4 }).qty).toBeCloseTo(25, 2);
    expect(calculate('generic', { dims: { L: 10, W: 5, H: 2 }, out_unit: 'cft', rate: 1 }).qty).toBeCloseTo(100, 1);
  });
  it('plaster 20×10 ft = 200 sqft × ₹10 = ₹2000 (spec example)', () => {
    const r = calculate('plaster', { dims: { L: 20, H: 10 }, out_unit: 'sqft', rate: 10 });
    expect(r.qty).toBeCloseTo(200, 1);
    expect(r.amount).toBeCloseTo(2000, 0);
    expect(r.materials.cement_bags).toBeGreaterThan(0);
  });
  it('plaster deductions per IS 1200: ≤0.5 m² none, 0.5–3 one face, >3 both faces + jambs', () => {
    const base = calculate('plaster', { dims: { L: 5, H: 3, faces: 2 }, unit: 'm', out_unit: 'sqm', rate: 1 }).qty; // 30 m²
    expect(base).toBe(30);
    expect(calculate('plaster', { dims: { L: 5, H: 3, faces: 2, openings: [{ w: 0.6, h: 0.6 }] }, unit: 'm', out_unit: 'sqm', rate: 1 }).qty).toBe(30);
    expect(calculate('plaster', { dims: { L: 5, H: 3, faces: 2, openings: [{ w: 1, h: 2 }] }, unit: 'm', out_unit: 'sqm', rate: 1 }).qty).toBe(28);
    // 2 × 2 = 4 m² opening, both faces deducted (8), jambs (2×2 + 2) × 0.23 = 1.38 added
    expect(calculate('plaster', { dims: { L: 5, H: 3, faces: 2, jamb_depth: 0.23, openings: [{ w: 2, h: 2 }] }, unit: 'm', out_unit: 'sqm', rate: 1 }).qty).toBe(23.38);
  });
  it('brickwork: volume, opening deduction > 0.1 m², bricks per m³', () => {
    const r = calculate('brickwork', { dims: { L: 10, H: 3, T: 0.23 }, unit: 'm', out_unit: 'cum', rate: 6000 });
    expect(r.qty).toBe(6.9);
    expect(r.amount).toBe(41400);
    expect(r.materials.bricks_nag).toBe(Math.ceil(6.9 * 500 * 1.05));
    const withDoor = calculate('brickwork', { dims: { L: 10, H: 3, T: 0.23, openings: [{ w: 1, h: 2.1 }, { w: 0.3, h: 0.3 }] }, unit: 'm', out_unit: 'cum', rate: 1 });
    expect(withDoor.qty).toBe(round(6.9 - 2.1 * 0.23, 3)); // small vent (0.09 m²) not deducted
  });
  it('concrete M20 1:1.5:3, dry factor 1.54', () => {
    const r = calculate('concrete', { dims: { L: 1, B: 1, D: 1 }, unit: 'm', out_unit: 'cum', rate: 7800, grade: 'M20' });
    expect(r.qty).toBe(1);
    expect(r.materials.cement_bags).toBe(round(1.54 / 5.5 / 0.0347, 2)); // ≈ 8.07 bags
    expect(r.amount).toBe(7800);
  });
  it('concrete grade passed inside dims', () => {
    const r = calculate('concrete', { dims: { L: 1, B: 1, D: 1, grade: 'M15' }, unit: 'm', out_unit: 'cum', rate: 1 });
    expect(r.materials.cement_bags).toBe(round(1.54 / 7 / 0.0347, 2));
  });
  it('tiles count with wastage', () => {
    const r = calculate('tiles', { dims: { L: 4, W: 3, tile_w_mm: 600, tile_h_mm: 600, wastage_pct: 5, per_box: 4 }, unit: 'm', out_unit: 'sqm', rate: 100 });
    expect(r.qty).toBe(12);
    expect(r.materials.tiles_nag).toBe(Math.ceil((12 / 0.36) * 1.05)); // 35
    expect(r.materials.boxes).toBe(9);
  });
  it('excavation, shuttering, steel, flooring', () => {
    expect(calculate('excavation', { dims: { L: 10, B: 5, D: 2 }, unit: 'm', out_unit: 'cum', rate: 220 }).amount).toBe(22000);
    expect(calculate('shuttering', { dims: { member: 'beam', L: 5, B: 0.23, D: 0.45 }, unit: 'm', out_unit: 'sqm', rate: 1 }).qty).toBe(5.65);
    expect(calculate('shuttering', { dims: { member: 'column', L: 0.3, B: 0.3, H: 3, nos: 4 }, unit: 'm', out_unit: 'sqm', rate: 1 }).qty).toBe(14.4);
    expect(calculate('steel', { dims: { dia_mm: 12, length: 12, nos: 10 }, unit: 'm', rate: 62 }).qty).toBe(round((144 / 162) * 120, 3));
    const f = calculate('flooring', { dims: { L: 4, W: 3, door_width: 1 }, unit: 'm', out_unit: 'sqm', rate: 1 });
    expect(f.qty).toBe(12);
    expect(f.materials.skirting_rft).toBe(round(13 * 3.28084, 2));
  });
  it('rejects bad / abnormal input', () => {
    expect(() => calculate('plaster', { dims: { L: 0, H: 10 }, rate: 10 })).toThrow();
    expect(() => calculate('plaster', { dims: { L: -5, H: 10 }, rate: 10 })).toThrow();
    expect(() => calculate('plaster', { dims: { L: 99999, H: 10 }, rate: 10 })).toThrow();
    expect(() => calculate('plaster', { dims: { L: 10, H: 10 }, rate: -1 })).toThrow();
    expect(() => calculate('nope', { dims: {} })).toThrow();
    expect(() => calculate('steel', { dims: { dia_mm: 11, length: 5 } })).toThrow();
  });
  it('unit conversion for billing', () => {
    expect(convertQty(107.639, 'sqft', 'sqm')).toBe(10);
    expect(convertQty(35.3147, 'cft', 'cum')).toBe(1);
    expect(convertQty(5, 'sqft', 'cum')).toBeNull();
    expect(convertQty(2, 'ton', 'kg')).toBe(2000);
  });
});

describe('site health & labour suggestion', () => {
  it('perfect site scores 100', () => { expect(siteHealth({ budget: 100, cost: 40, progressPct: 50 }).score).toBe(100); });
  it('penalties add up deterministically', () => {
    const h = siteHealth({ budget: 1000000, cost: 700000, progressPct: 40, delayDays: 10, missingDays: 2, overdueAmount: 50000, contractValue: 1000000, lowStockCount: 2 });
    // overrun 70-40=30 → (25*1.2)=30; delay 15; missing 6; overdue 5; low 4 → 100-60 = 40
    expect(h.score).toBe(40);
    expect(h.grade).toBe('bad');
    expect(h.reasons.map((r) => r.key)).toEqual(['cost_overrun', 'delay', 'missing_entry', 'overdue', 'low_stock']);
  });
  it('stage delay days', () => {
    expect(stageDelayDays({ planned_end: '2026-01-10', progress_pct: 50 }, '2026-01-15')).toBe(5);
    expect(stageDelayDays({ planned_end: '2026-01-10', actual_end: '2026-01-12', progress_pct: 100 }, '2026-02-01')).toBe(2);
    expect(stageDelayDays({ planned_end: '2026-01-20', progress_pct: 50 }, '2026-01-15')).toBe(0);
  });
  it('next-day labour', () => {
    expect(suggestLabour({ remainingQty: 6000, daysLeft: 10, avgOutputPerManday: 100, helpersPerMistri: 1 })).toEqual({ target_qty: 600, mandays: 6, mistri: 3, helpers: 3 });
    expect(suggestLabour({ remainingQty: 0, daysLeft: 5, avgOutputPerManday: 10 })).toBeNull();
  });
});

describe('geofence', () => {
  const sites = [{ id: 1, lat: 30.1305, lng: 78.3247, radius_m: 150 }, { id: 2, lat: 30.1236, lng: 78.3296, radius_m: 120 }];
  const at = (m) => new Date(Date.UTC(2026, 0, 1, 4, m));
  it('haversine', () => { expect(Math.round(haversineM(30.1305, 78.3247, 30.1236, 78.3296))).toBeGreaterThan(850); });
  it('enter → stay → exit needs 2 outside fixes beyond buffer', () => {
    let s = { site_id: null };
    let r = evaluateFence(s, { lat: 30.1306, lng: 78.3248, accuracy: 20, at: at(0) }, sites);
    expect(r.events).toEqual([{ kind: 'in', site_id: 1, at: at(0) }]);
    s = r.state;
    r = evaluateFence(s, { lat: 30.1318, lng: 78.3247, accuracy: 20, at: at(5) }, sites); // ~145 m, inside
    expect(r.events).toEqual([]);
    r = evaluateFence(r.state, { lat: 30.1330, lng: 78.3247, accuracy: 20, at: at(10) }, sites); // ~280 m: 1st outside
    expect(r.events).toEqual([]);
    r = evaluateFence(r.state, { lat: 30.1340, lng: 78.3247, accuracy: 20, at: at(12) }, sites); // 2nd outside → out at first outside time
    expect(r.events).toEqual([{ kind: 'out', site_id: 1, at: at(10) }]);
    expect(r.state.site_id).toBeNull();
  });
  it('one bad fix does not mark out; poor accuracy ignored', () => {
    let r = evaluateFence({ site_id: 1 }, { lat: 30.135, lng: 78.3247, accuracy: 20, at: at(1) }, sites);
    r = evaluateFence(r.state, { lat: 30.1305, lng: 78.3247, accuracy: 20, at: at(2) }, sites);
    expect(r.state).toMatchObject({ site_id: 1, outside_count: 0 });
    const ign = evaluateFence({ site_id: 1 }, { lat: 31, lng: 79, accuracy: 900, at: at(3) }, sites);
    expect(ign.ignored).toBe(true);
    expect(ign.events).toEqual([]);
  });
  it('moving from site 1 directly to site 2', () => {
    let r = evaluateFence({ site_id: 1 }, { lat: 30.1236, lng: 78.3296, accuracy: 10, at: at(30) }, sites);
    r = evaluateFence(r.state, { lat: 30.1237, lng: 78.3296, accuracy: 10, at: at(31) }, sites);
    expect(r.events.map((e) => e.kind)).toEqual(['out', 'in']);
    expect(r.state.site_id).toBe(2);
  });
});

describe('Hinglish / Hindi command parser (no tokens)', () => {
  it('expense', () => {
    expect(parseCommand('chai 200 kharcha')).toMatchObject({ intent: 'expense', args: { amount: 200, category: 'chai_nashta' } });
    expect(parseCommand('पाँच सौ चाय खर्च')).toMatchObject({ intent: 'expense', args: { amount: 500 } });
    expect(parseCommand('do hazar diesel kharcha')).toMatchObject({ args: { amount: 2000, category: 'machinery' } });
  });
  it('attendance', () => {
    expect(parseCommand('Ramesh Suresh hazir')).toMatchObject({ intent: 'attendance', args: { workers: [{ name: 'Ramesh', status: 'P' }, { name: 'Suresh', status: 'P' }] } });
    expect(parseCommand('Pappu half day').args.workers[0].status).toBe('H');
    expect(parseCommand('Kamal absent').args.workers[0].status).toBe('A');
  });
  it('advance, material, query', () => {
    expect(parseCommand('Ramesh ko 500 kharchi')).toMatchObject({ intent: 'advance', args: { worker: 'Ramesh', amount: 500, kind: 'kharchi' } });
    expect(parseCommand('cement 10 bag laga')).toMatchObject({ intent: 'material_use', args: { material: 'cement', qty: 10 } });
    expect(parseCommand('15 bag cement aaya 390 rate')).toMatchObject({ intent: 'material_in' });
    expect(parseCommand('is site pe kitna kharcha hua')).toMatchObject({ intent: 'query', args: { metric: 'expense' } });
    expect(parseCommand('aaj fayda hua ya nuksan?')).toMatchObject({ intent: 'query', args: { metric: 'pnl' } });
    expect(parseCommand('blah blah')).toBeNull();
  });
  it('Devanagari names match roman names', () => {
    expect(translit('रमेश')).toBe('ramesh');
    expect(matchName('रमेश', [{ id: 1, name: 'Ramesh Kumar' }, { id: 2, name: 'Mahesh Singh' }]).item.id).toBe(1);
    expect(matchName('suresh', [{ id: 1, name: 'Suresh Singh' }]).score).toBeGreaterThan(0.8);
    expect(matchName('xyz', [{ id: 1, name: 'Ramesh' }])).toBeNull();
    expect(normalizeNumbers('डेढ़ हजार')).toBe('1500');
  });
});

describe('Tally voucher & automation template', () => {
  it('balanced voucher XML, debit negative', () => {
    const x = voucherXml({ type: 'Purchase', date: '2026-04-05', number: 'B1', party: 'V', narration: 'n', lines: [{ ledger: 'Purchase', amount: 1000, debit: true }, { ledger: 'Input CGST', amount: 90, debit: true }, { ledger: 'Input SGST', amount: 90, debit: true }, { ledger: 'V', amount: 1180, debit: false }] });
    expect(x).toContain('<DATE>20260405</DATE>');
    expect(x).toContain('<AMOUNT>-1000.00</AMOUNT>');
    expect(x).toContain('<AMOUNT>1180.00</AMOUNT>');
  });
  it('unbalanced voucher is refused', () => {
    expect(() => voucherXml({ type: 'Payment', date: '2026-04-05', number: 'X', lines: [{ ledger: 'A', amount: 10, debit: true }, { ledger: 'B', amount: 9, debit: false }] })).toThrow(/not balanced/);
  });
  it('escapes XML', () => {
    expect(voucherXml({ type: 'Payment', date: '2026-04-05', number: 'X', narration: 'A & B <c>', lines: [{ ledger: 'A', amount: 1, debit: true }, { ledger: 'B', amount: 1, debit: false }] })).toContain('A &amp; B &lt;c&gt;');
  });
  it('template rendering', () => {
    expect(renderTemplate('{employee} late {count} times ({x})', { employee: 'Pappu', count: 10 })).toBe('Pappu late 10 times ({x})');
  });
});
