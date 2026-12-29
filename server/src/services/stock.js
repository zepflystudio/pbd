import { assertCanIssue, lowStock, stockBalances } from '../lib/calc/stock.js';
import { insertRow } from '../lib/crud.js';
import { audit } from '../lib/audit.js';
import { emit } from './events.js';

export async function balance(db, siteId, materialId) {
  // Lock the material row so concurrent issues cannot overdraw stock.
  await db.q('SELECT id FROM materials WHERE id=$1 FOR UPDATE', [materialId]);
  const r = await db.one('SELECT COALESCE(SUM(qty),0) AS bal FROM stock_moves WHERE site_id=$1 AND material_id=$2', [siteId, materialId]);
  return Number(r.bal);
}

/** Record a stock movement. Outgoing moves (qty < 0) are checked against the live balance. */
export async function move(db, ctx, m) {
  if (Number(m.qty) < 0) assertCanIssue(await balance(db, m.site_id, m.material_id), -Number(m.qty));
  const row = await insertRow(db, 'stock_moves', { ...m, created_by: ctx.user?.id ?? null });
  await audit(db, ctx, { action: 'create', entity: 'stock_moves', entity_id: row.id, site_id: row.site_id, value: row });
  emit('stock.moved', row);
  return row;
}

export async function siteStock(db, siteIds) {
  const params = [];
  let w = '';
  if (siteIds) { params.push(siteIds); w = 'WHERE s.site_id = ANY($1::int[])'; }
  return db.many(
    `SELECT s.site_id, si.name AS site_name, m.id AS material_id, m.name, m.unit, m.min_stock, m.reorder_qty, m.last_rate,
            SUM(s.qty) AS balance,
            SUM(CASE WHEN s.kind='consume' AND s.date >= CURRENT_DATE - 14 THEN -s.qty ELSE 0 END) / 14.0 AS avg_daily_use
       FROM stock_moves s JOIN materials m ON m.id = s.material_id JOIN sites si ON si.id = s.site_id
       ${w}
      GROUP BY s.site_id, si.name, m.id ORDER BY si.name, m.name`, params);
}

/** Low stock per site, using deterministic calc. */
export async function lowStockBySite(db, siteIds) {
  const mats = await db.many('SELECT * FROM materials WHERE active');
  const sites = await db.many(`SELECT id, name FROM sites WHERE status='running' ${siteIds ? 'AND id = ANY($1::int[])' : ''}`, siteIds ? [siteIds] : []);
  const out = [];
  for (const s of sites) {
    const moves = await db.many('SELECT material_id, qty FROM stock_moves WHERE site_id=$1', [s.id]);
    const used = new Set(moves.map((m) => Number(m.material_id)));
    const list = lowStock(mats.filter((m) => used.has(m.id)), stockBalances(moves));
    for (const l of list) out.push({ ...l, site_id: s.id, site_name: s.name });
  }
  return out;
}
