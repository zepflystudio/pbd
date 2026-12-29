import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

// NUMERIC → Number for JSON; DATE stays 'YYYY-MM-DD' string (no timezone shift); INT8 → Number.
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

let pool;
export function getPool() {
  if (!pool) {
    if (!config.databaseUrl) throw new Error('DATABASE_URL is not set');
    pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10, idleTimeoutMillis: 30000 });
    pool.on('error', (e) => console.error('[db] idle client error', e.message));
  }
  return pool;
}
export function setDatabaseUrl(url) { config.databaseUrl = url; }

/** Parameterised query only. Never interpolate user input into SQL text. */
export const q = (text, params = []) => getPool().query(text, params);
export const one = async (text, params) => (await q(text, params)).rows[0] || null;
export const many = async (text, params) => (await q(text, params)).rows;

/** Run fn(client) in a transaction. client has the same q/one/many helpers. */
export async function tx(fn) {
  const c = await getPool().connect();
  const db = wrap(c);
  try {
    await c.query('BEGIN');
    const r = await fn(db);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
export function wrap(c) {
  return {
    raw: c,
    q: (t, p = []) => c.query(t, p),
    one: async (t, p) => (await c.query(t, p)).rows[0] || null,
    many: async (t, p) => (await c.query(t, p)).rows,
  };
}
export const dbRoot = { q, one, many };

const here = path.dirname(fileURLToPath(import.meta.url));
export async function migrate() {
  await q(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const dir = path.resolve(here, '../migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    const done = await one('SELECT 1 FROM schema_migrations WHERE name=$1', [f]);
    if (done) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    await tx(async (db) => {
      await db.q(sql);
      await db.q('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
    });
    console.log(`[db] migrated ${f}`);
  }
}

export async function closePool() { if (pool) { await pool.end(); pool = null; } }
