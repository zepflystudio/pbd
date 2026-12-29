// Daily database backup — portable logical dump (every table → gzipped JSON) that needs no external tools.
// If `pg_dump` is on PATH (Docker image), a native custom-format dump is written alongside it.
// Restore: `npm run restore -- <file.json.gz>` (see README). Old backups pruned after BACKUP_KEEP_DAYS.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { config } from '../config.js';
import { many, tx, q } from '../db.js';

// Insert order respects foreign keys.
export const TABLES = ['settings', 'sites', 'site_stages', 'boq_items', 'employees', 'users', 'user_sites', 'contractors', 'vendors', 'materials',
  'customers', 'files', 'contractor_bills', 'ra_bills', 'ra_bill_items', 'client_receipts', 'measurements', 'attendance', 'advances', 'labour_payments', 'contractor_payments',
  'purchase_orders', 'po_items', 'grns', 'grn_items', 'stock_moves', 'material_requests', 'transfers', 'vendor_payments', 'trade_docs', 'trade_doc_items', 'customer_receipts', 'cash_entries', 'tools', 'tool_moves', 'expenses', 'dprs',
  'day_locks', 'audit_log', 'gps_points', 'site_visits', 'alerts', 'automation_rules', 'automation_runs', 'reminders', 'wa_contacts', 'wa_messages', 'wa_auth',
  'doc_counters', 'ai_cache', 'ai_usage'];
const SKIP_ON_BACKUP = new Set(['sessions', 'idempotency_keys']);

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

export async function runBackup({ reason = 'scheduled' } = {}) {
  fs.mkdirSync(config.backup.dir, { recursive: true });
  const data = { format: 'pbd-erp-backup', version: 1, created_at: new Date().toISOString(), reason, tables: {} };
  for (const t of TABLES) {
    if (SKIP_ON_BACKUP.has(t)) continue;
    data.tables[t] = await many(`SELECT * FROM "${t}"`);
  }
  const file = path.join(config.backup.dir, `pbd-backup-${stamp()}.json.gz`);
  const json = JSON.stringify(data, (k, v) => (v && v.type === 'Buffer' && Array.isArray(v.data) ? { $bytes: Buffer.from(v.data).toString('base64') } : v));
  fs.writeFileSync(file, zlib.gzipSync(json));
  let nativeFile = null;
  const pd = spawnSync('pg_dump', ['--version'], { encoding: 'utf8' });
  if (pd.status === 0 && config.databaseUrl) {
    nativeFile = file.replace('.json.gz', '.dump');
    const r = spawnSync('pg_dump', ['-Fc', '-f', nativeFile, config.databaseUrl], { encoding: 'utf8' });
    if (r.status !== 0) { console.error('[backup] pg_dump failed:', r.stderr); nativeFile = null; }
  }
  prune();
  const size = fs.statSync(file).size;
  console.log(`[backup] ${path.basename(file)} (${Math.round(size / 1024)} KB)`);
  return { file: path.basename(file), size, native: nativeFile ? path.basename(nativeFile) : null };
}

function prune() {
  const cutoff = Date.now() - config.backup.keepDays * 86400000;
  for (const f of fs.readdirSync(config.backup.dir)) {
    if (!/^pbd-backup-/.test(f)) continue;
    const fp = path.join(config.backup.dir, f);
    if (fs.statSync(fp).mtimeMs < cutoff) fs.rmSync(fp);
  }
}

export function listBackups() {
  if (!fs.existsSync(config.backup.dir)) return [];
  return fs.readdirSync(config.backup.dir).filter((f) => /^pbd-backup-/.test(f))
    .map((f) => { const s = fs.statSync(path.join(config.backup.dir, f)); return { file: f, size: s.size, created_at: s.mtime.toISOString() }; })
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export const backupPath = (name) => {
  const safe = path.basename(String(name));
  if (!/^pbd-backup-[\w-]+\.(json\.gz|dump)$/.test(safe)) return null;
  const fp = path.join(config.backup.dir, safe);
  return fs.existsSync(fp) ? fp : null;
};

/** Replace ALL data with the backup contents (in one transaction). */
export async function restoreBackup(file) {
  const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'), (k, v) => (v && typeof v === 'object' && v.$bytes ? Buffer.from(v.$bytes, 'base64') : v));
  if (raw.format !== 'pbd-erp-backup') throw new Error('Not a PBD ERP backup file');
  await tx(async (db) => {
    await db.q('SET LOCAL session_replication_role = replica'); // skip FK checks while reloading
    await db.q(`TRUNCATE ${[...TABLES, 'sessions', 'idempotency_keys'].map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
    const cols = await db.many(`SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema='public'`);
    for (const t of TABLES) {
      const rows = raw.tables[t] || [];
      const types = Object.fromEntries(cols.filter((c) => c.table_name === t).map((c) => [c.column_name, c.data_type]));
      for (const row of rows) {
        const keys = Object.keys(row).filter((k) => k in types);
        const vals = keys.map((k) => (types[k] === 'jsonb' && row[k] !== null ? JSON.stringify(row[k]) : row[k]));
        await db.q(`INSERT INTO "${t}" (${keys.map((k) => `"${k}"`).join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')})`, vals);
      }
    }
    // Reset sequences to max(id)
    const seqs = await db.many(`SELECT table_name, column_name, pg_get_serial_sequence('"' || table_name || '"', column_name) AS seq FROM information_schema.columns WHERE table_schema='public' AND column_default LIKE 'nextval%'`);
    for (const s of seqs) if (s.seq) await db.q(`SELECT setval($1, COALESCE((SELECT MAX("${s.column_name}") FROM "${s.table_name}"), 0) + 1, false)`, [s.seq]);
  });
  return { restored: Object.fromEntries(TABLES.map((t) => [t, (raw.tables[t] || []).length])), created_at: raw.created_at };
}

export { q };
