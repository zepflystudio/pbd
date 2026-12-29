import { add, sub, div, mul, round, toScaled, fromScaled } from '../money.js';
import { STATUS_FACTOR } from './payroll.js';

/**
 * Daily labour Profit / Loss.
 *
 * Inputs (one site, one day — or many days; grouping is by `date`):
 *   attendance:   [{ employee_id, date, status, amount, name?, type? }]
 *   measurements: [{ id, date, work_type, qty, unit, rate, amount, mistri_id, team: [employee_id] }]
 *
 * Rule: each worker's wage for a day is split equally across the measurements
 * whose team (mistri + team[]) includes them that day. Wages of workers who are
 * present but on no measurement remain "unallocated" (still a cost of the site/day).
 *
 * Work value = qty × rate (already stored as `amount`, computed by the server).
 * Profit = work value − labour cost.
 */
export function dailyPnl({ attendance = [], measurements = [] }) {
  const att = new Map(); // key date|emp -> row
  for (const a of attendance) att.set(`${a.date}|${a.employee_id}`, a);

  // workers -> list of measurements per date
  const assign = new Map(); // date|emp -> [measurement ids]
  for (const m of measurements) {
    for (const e of teamOf(m)) {
      const k = `${m.date}|${e}`;
      if (!assign.has(k)) assign.set(k, []);
      assign.get(k).push(m.id);
    }
  }

  const perMeasurement = measurements.map((m) => {
    let cost = 0n, mandays = 0n;
    const workers = [];
    for (const e of teamOf(m)) {
      const k = `${m.date}|${e}`;
      const a = att.get(k);
      if (!a || a.status === 'A') continue;
      const share = assign.get(k).length;
      const c = toScaled(a.amount) / BigInt(share);
      cost += c;
      mandays += toScaled(STATUS_FACTOR[a.status]) / BigInt(share);
      workers.push(e);
    }
    const costN = fromScaled(cost, 2);
    const md = fromScaled(mandays, 3);
    return {
      id: m.id,
      date: m.date,
      work_type: m.work_type,
      mistri_id: m.mistri_id ?? null,
      qty: round(m.qty, 3),
      unit: m.unit,
      rate: round(m.rate, 2),
      value: round(m.amount, 2),
      cost: costN,
      profit: sub(m.amount, costN),
      mandays: md,
      output_per_manday: md > 0 ? div(m.qty, md, 2) : null,
      workers,
    };
  });

  let unallocated = 0n;
  for (const [k, a] of att) {
    if (a.status === 'A') continue;
    if (!assign.has(k)) unallocated += toScaled(a.amount);
  }

  const labourCost = add(...attendance.map((a) => a.amount));
  const workValue = add(...measurements.map((m) => m.amount));
  return {
    labour_cost: labourCost,
    work_value: workValue,
    profit: sub(workValue, labourCost),
    unallocated_cost: fromScaled(unallocated, 2),
    items: perMeasurement,
  };
}

function teamOf(m) {
  const s = new Set();
  if (m.mistri_id) s.add(Number(m.mistri_id));
  for (const t of m.team || []) s.add(Number(t));
  return [...s];
}

/** Group P&L items by a key function → totals + average output. */
export function groupPnl(items, keyFn) {
  const g = new Map();
  for (const it of items) {
    const k = keyFn(it);
    if (k === null || k === undefined) continue;
    if (!g.has(k)) g.set(k, { key: k, value: 0n, cost: 0n, qty: 0n, mandays: 0n, entries: 0, unit: it.unit });
    const r = g.get(k);
    r.value += toScaled(it.value);
    r.cost += toScaled(it.cost);
    r.qty += toScaled(it.qty);
    r.mandays += toScaled(it.mandays);
    r.entries++;
    if (r.unit !== it.unit) r.unit = 'mixed';
  }
  return [...g.values()].map((r) => {
    const value = fromScaled(r.value, 2), cost = fromScaled(r.cost, 2), qty = fromScaled(r.qty, 3), md = fromScaled(r.mandays, 3);
    return {
      key: r.key, entries: r.entries, unit: r.unit, qty, mandays: md, value, cost,
      profit: sub(value, cost),
      avg_output_per_manday: md > 0 && r.unit !== 'mixed' ? div(qty, md, 2) : null,
    };
  });
}

/**
 * Per-worker view: each worker's wage vs. their share of work value.
 * Share of value = measurement value split equally among its workers.
 */
export function perWorkerPnl(pnl, attendance) {
  const res = new Map();
  for (const a of attendance) {
    if (a.status === 'A') continue;
    const r = res.get(a.employee_id) || { employee_id: a.employee_id, name: a.name, type: a.type, cost: 0n, value: 0n, days: 0n, qty_by_unit: {} };
    r.cost += toScaled(a.amount);
    r.days += toScaled(STATUS_FACTOR[a.status]);
    res.set(a.employee_id, r);
  }
  for (const it of pnl.items) {
    if (!it.workers.length) continue;
    const share = toScaled(it.value) / BigInt(it.workers.length);
    for (const e of it.workers) {
      const r = res.get(e);
      if (!r) continue;
      r.value += share;
      r.qty_by_unit[it.unit] = (r.qty_by_unit[it.unit] || 0) + Number(div(it.qty, it.workers.length, 3));
    }
  }
  return [...res.values()].map((r) => {
    const cost = fromScaled(r.cost, 2), value = fromScaled(r.value, 2), days = fromScaled(r.days, 2);
    const qty_by_unit = Object.fromEntries(Object.entries(r.qty_by_unit).map(([u, q]) => [u, round(q, 3)]));
    return {
      employee_id: r.employee_id, name: r.name, type: r.type, days, cost, value,
      profit: sub(value, cost),
      qty_by_unit,
      avg_output_per_day: days > 0 ? Object.fromEntries(Object.entries(qty_by_unit).map(([u, q]) => [u, div(q, days, 2)])) : {},
    };
  });
}

/** Site-level overall P&L: income (billed) vs all costs. */
export function siteFinancials({ billed = 0, received = 0, labour = 0, material = 0, expenses = 0, contractor = 0, budget = 0 }) {
  const cost = add(labour, material, expenses, contractor);
  return {
    billed: round(billed), received: round(received), receivable: sub(billed, received),
    labour: round(labour), material: round(material), expenses: round(expenses), contractor: round(contractor),
    total_cost: cost,
    profit: sub(billed, cost),
    budget: round(budget),
    budget_used_pct: Number(budget) > 0 ? div(mul(cost, 100), budget, 1) : null,
  };
}
