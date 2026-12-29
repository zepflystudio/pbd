// Starts the bundled PostgreSQL when DATABASE_URL is not set. Used by start / backup / restore / tests.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function ensureEnvFile() {
  const envPath = path.join(ROOT, '.env');
  if (process.env.SKIP_ENV_FILE) return;
  if (!fs.existsSync(envPath) && process.env.ENCRYPTION_KEY) return; // configured via real env (Docker/hosting)
  if (!fs.existsSync(envPath)) {
    let t = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
    t = t.replace(/^ENCRYPTION_KEY=$/m, `ENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}`);
    t = t.replace(/^EMBEDDED_PG_PASSWORD=$/m, `EMBEDDED_PG_PASSWORD=${crypto.randomBytes(18).toString('base64url')}`);
    fs.writeFileSync(envPath, t, { mode: 0o600 });
    console.log('[setup] created .env with random ENCRYPTION_KEY and DB password');
  }
  process.loadEnvFile(envPath);
}

let embedded = null;
export async function ensureDatabase({ dataDir, dbName = 'pbd', port } = {}) {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = path.resolve(ROOT, dataDir || path.join(process.env.DATA_DIR || 'data', 'pg'));
  const pw = process.env.EMBEDDED_PG_PASSWORD || 'pbd-local-only';
  const p = Number(port || process.env.EMBEDDED_PG_PORT || 54329);
  embedded = new EmbeddedPostgres({ databaseDir: dir, user: 'pbd', password: pw, port: p, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C', '--auth=scram-sha-256'], onLog: () => {}, onError: (e) => { const s = String(e); if (/FATAL|PANIC/.test(s)) console.error('[pg]', s.trim()); } });
  if (!fs.existsSync(path.join(dir, 'PG_VERSION'))) { console.log('[setup] initialising embedded PostgreSQL in', dir); await embedded.initialise(); }
  if (fs.existsSync(path.join(dir, 'postmaster.pid'))) {
    // A previous run was killed without shutting PostgreSQL down: stop it cleanly before starting again.
    const bin = path.join(path.dirname(createRequire(import.meta.url).resolve('embedded-postgres')), '..', '..', '@embedded-postgres');
    const pgctl = fs.readdirSync(bin).map((d) => path.join(bin, d, 'native', 'bin', process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl')).find((p) => fs.existsSync(p));
    if (pgctl) (await import('node:child_process')).spawnSync(pgctl, ['stop', '-D', dir, '-m', 'fast'], { stdio: 'ignore' });
  }
  await embedded.start();
  const c = embedded.getPgClient();
  await c.connect();
  const ex = await c.query('SELECT 1 FROM pg_database WHERE datname=$1', [dbName]);
  if (!ex.rowCount) await c.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}" ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
  await c.end();
  const url = `postgres://pbd:${encodeURIComponent(pw)}@127.0.0.1:${p}/${dbName}`;
  process.env.DATABASE_URL = url;
  return url;
}
export async function stopDatabase() { if (embedded) { await embedded.stop().catch(() => {}); embedded = null; } }
export { ROOT };
