import { add, sub, mul, div, round, toScaled, fromScaled, cmp } from '../money.js';

/** Balance per material from a list of stock moves (+in / −out). */
export function stockBalances(moves) {
  const m = new Map();
  for (const mv of moves) {
    const k = Number(mv.material_id);
    m.set(k, (m.get(k) || 0n) + toScaled(mv.qty));
  }
  return Object.fromEntries([...m].map(([k, v]) => [k, fromScaled(v, 3)]));
}

/** Throws if issuing `qty` would push stock below zero. */
export function assertCanIssue(balance, qty) {
  if (cmp(qty, 0) <= 0) throw Object.assign(new Error('Quantity zero se zyada honi chahiye'), { status: 400 });
  if (cmp(balance, qty) < 0) {
    throw Object.assign(new Error(`Stock kam hai: available ${round(balance, 3)}, maanga ${round(qty, 3)}`), { status: 400 });
  }
}

/** Weighted average rate of incoming stock (for valuation of consumption). */
export function weightedAvgRate(moves) {
  let q = 0n, v = 0n;
  for (const mv of moves) {
    if (Number(mv.qty) > 0 && Number(mv.rate) > 0) {
      q += toScaled(mv.qty);
      v += (toScaled(mv.qty) * toScaled(mv.rate)) / 1000000n;
    }
  }
  if (q === 0n) return 0;
  return fromScaled((v * 1000000n) / q, 2);
}

/**
 * Low-stock list and draft PO quantity.
 * Low when balance < min_stock. Suggested order = max(reorder_qty, 2 × min_stock − balance).
 */
export function lowStock(materials, balances) {
  const out = [];
  for (const mat of materials) {
    const bal = balances[mat.id] ?? 0;
    if (Number(mat.min_stock) > 0 && cmp(bal, mat.min_stock) < 0) {
      const need = sub(mul(mat.min_stock, 2, 3), bal);
      const suggested = cmp(mat.reorder_qty || 0, need) > 0 ? round(mat.reorder_qty, 3) : round(need, 3);
      out.push({ material_id: mat.id, name: mat.name, unit: mat.unit, balance: round(bal, 3), min_stock: round(mat.min_stock, 3), suggested_qty: suggested, rate: round(mat.last_rate || 0) });
    }
  }
  return out;
}

/** Transfer receive: receiver may confirm a smaller qty (shortage) but never more than dispatched. */
export function transferReceiveQty(dispatched, received) {
  const r = received === undefined || received === null || received === '' ? dispatched : received;
  if (cmp(r, 0) <= 0) throw Object.assign(new Error('Received qty galat hai'), { status: 400 });
  if (cmp(r, dispatched) > 0) throw Object.assign(new Error('Received qty bheji gayi qty se zyada nahi ho sakti'), { status: 400 });
  return { received: round(r, 3), shortage: round(sub(dispatched, r), 3) };
}

/** Days of stock left at the recent average daily consumption. */
export function daysOfStock(balance, avgDailyUse) {
  if (!avgDailyUse || Number(avgDailyUse) <= 0) return null;
  return div(balance, avgDailyUse, 1);
}

export { add };
