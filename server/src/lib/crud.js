// Generic CRUD with: role checks, site scoping, edit-window/lock guard, validation, audit log, events.
import express from 'express';
import { tx, many, one } from '../db.js';
import { r } from './route.js';
import { parse } from './validate.js';
import { assertSite, siteSql, canSite } from '../middleware/auth.js';
import { assertEditable } from './guard.js';
import { audit } from './audit.js';
import { notFound, forbidden } from './errors.js';
import { emit } from '../services/events.js';

const IDENT = /^[a-z_][a-z0-9_]*$/;
const ident = (s) => { if (!IDENT.test(s)) throw new Error(`bad identifier ${s}`); return `"${s}"`; };

export async function insertRow(db, table, data) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  const cols = keys.map(ident).join(',');
  const vals = keys.map((_, i) => `$${i + 1}`).join(',');
  return db.one(`INSERT INTO ${ident(table)} (${cols}) VALUES (${vals}) RETURNING *`, keys.map((k) => toDb(data[k])));
}
export async function updateRow(db, table, id, data) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined && k !== 'id');
  if (!keys.length) return db.one(`SELECT * FROM ${ident(table)} WHERE id=$1`, [id]);
  const set = keys.map((k, i) => `${ident(k)}=$${i + 2}`).join(',');
  return db.one(`UPDATE ${ident(table)} SET ${set} WHERE id=$1 RETURNING *`, [id, ...keys.map((k) => toDb(data[k]))]);
}
const toDb = (v) => (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !Buffer.isBuffer(v) ? JSON.stringify(v) : v);

/**
 * Shared create/update/delete with every rule applied. Used by REST routes, AI confirm and automations.
 */
export async function createEntity(db, ctx, def, input) {
  const data = parse(def.schema, input);
  if (def.siteCol) assertSite(ctx, data[def.siteCol]);
  if (def.dateCol) await assertEditable(db, { ...ctx, mode: 'create' }, { site_id: data[def.siteCol], dates: [data[def.dateCol]] });
  if (def.beforeCreate) await def.beforeCreate(db, ctx, data);
  if (def.createdBy !== false && ctx.user) data.created_by = ctx.user.id;
  const row = await insertRow(db, def.table, data);
  if (def.afterCreate) await def.afterCreate(db, ctx, row);
  await audit(db, ctx, { action: 'create', entity: def.entity || def.table, entity_id: row.id, site_id: def.siteCol ? row[def.siteCol] : null, value: row });
  emit(`${def.entity || def.table}.created`, row);
  return row;
}

export async function updateEntity(db, ctx, def, id, input) {
  const old = await db.one(`SELECT * FROM ${ident(def.table)} WHERE id=$1 FOR UPDATE`, [id]);
  if (!old) throw notFound();
  if (def.siteCol && old[def.siteCol] && !canSite(ctx, old[def.siteCol])) throw forbidden('Yeh site aapko assign nahi hai');
  const data = parse(def.updateSchema || def.schema.partial(), input);
  if (def.siteCol && data[def.siteCol] !== undefined) assertSite(ctx, data[def.siteCol]);
  if (def.dateCol) {
    await assertEditable(db, { ...ctx, mode: 'update' }, { site_id: data[def.siteCol] ?? old[def.siteCol], dates: [old[def.dateCol], data[def.dateCol]] });
  }
  if (def.beforeUpdate) await def.beforeUpdate(db, ctx, data, old);
  if (def.touch) data.updated_at = new Date();
  const row = await updateRow(db, def.table, id, data);
  if (def.afterUpdate) await def.afterUpdate(db, ctx, row, old);
  await audit(db, ctx, { action: 'update', entity: def.entity || def.table, entity_id: id, site_id: def.siteCol ? row[def.siteCol] : null, old, value: row });
  emit(`${def.entity || def.table}.updated`, row);
  return row;
}

export async function deleteEntity(db, ctx, def, id) {
  const old = await db.one(`SELECT * FROM ${ident(def.table)} WHERE id=$1 FOR UPDATE`, [id]);
  if (!old) throw notFound();
  if (def.siteCol && old[def.siteCol] && !canSite(ctx, old[def.siteCol])) throw forbidden('Yeh site aapko assign nahi hai');
  if (def.dateCol) await assertEditable(db, { ...ctx, mode: 'delete' }, { site_id: old[def.siteCol], dates: [old[def.dateCol]] });
  if (def.beforeDelete) await def.beforeDelete(db, ctx, old);
  await db.q(`DELETE FROM ${ident(def.table)} WHERE id=$1`, [id]);
  await audit(db, ctx, { action: 'delete', entity: def.entity || def.table, entity_id: id, site_id: def.siteCol ? old[def.siteCol] : null, old });
  emit(`${def.entity || def.table}.deleted`, old);
  return { ok: true, id: Number(id) };
}

/**
 * Builds an express router for a resource definition.
 * def.list: { select, from, filters: { query_param: 'sql column' }, order, search: ['col'] }
 */
export function crudRouter(def) {
  const router = express.Router();
  const R = r(router);
  const L = def.list || {};
  const from = L.from || `${ident(def.table)} t`;
  const select = L.select || 't.*';
  if (def.extend) def.extend(router, R); // custom routes first so '/summary' is not caught by '/:id'

  R.get('/', def.roles.read, async (req, ctx) => {
    const params = [];
    let where = 'WHERE 1=1';
    if (def.siteCol) where += siteSql(ctx, `t.${def.siteCol}`, params);
    for (const [p, col] of Object.entries(L.filters || {})) {
      const v = req.query[p];
      if (v === undefined || v === '') continue;
      params.push(String(v));
      where += ` AND ${col} = $${params.length}`;
    }
    if (def.dateCol) {
      if (req.query.from) { params.push(String(req.query.from)); where += ` AND t.${def.dateCol} >= $${params.length}::date`; }
      if (req.query.to) { params.push(String(req.query.to)); where += ` AND t.${def.dateCol} <= $${params.length}::date`; }
    }
    if (req.query.q && L.search) {
      params.push(`%${String(req.query.q).slice(0, 60)}%`);
      where += ` AND (${L.search.map((c) => `${c} ILIKE $${params.length}`).join(' OR ')})`;
    }
    if (L.where) where += ` AND ${L.where}`;
    const limit = Math.min(Number(req.query.limit) || 500, 5000);
    params.push(limit);
    return many(`SELECT ${select} FROM ${from} ${where} ORDER BY ${L.order || 't.id DESC'} LIMIT $${params.length}`, params);
  });

  R.get('/:id', def.roles.read, async (req, ctx) => {
    const row = await one(`SELECT ${select} FROM ${from} WHERE t.id=$1`, [req.params.id]);
    if (!row) throw notFound();
    if (def.siteCol && row[def.siteCol] && !canSite(ctx, row[def.siteCol])) throw forbidden();
    return row;
  });

  if (def.roles.create) R.post('/', def.roles.create, (req, ctx) => tx((db) => createEntity(db, ctx, def, req.body)));
  if (def.roles.update) R.put('/:id', def.roles.update, (req, ctx) => tx((db) => updateEntity(db, ctx, def, req.params.id, req.body)));
  if (def.roles.delete) R.delete('/:id', def.roles.delete, (req, ctx) => tx((db) => deleteEntity(db, ctx, def, req.params.id)));
  return router;
}
