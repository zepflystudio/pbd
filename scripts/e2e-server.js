// Test server for Playwright: fresh embedded DB (separate data dir/port), seed, built web app, port 4317.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ensureDatabase, stopDatabase, ROOT } from './db-bootstrap.js';

process.env.NODE_ENV = 'production';
process.env.SKIP_ENV_FILE = '1';
process.env.PORT = '4317';
process.env.COOKIE_SECURE = 'false';
process.env.SCHEDULER_ENABLED = 'false';
process.env.WA_ENABLED = 'false';
process.env.OPENAI_API_KEY = '';
process.env.DATA_DIR = 'data/e2e-files';
process.env.BACKUP_DIR = 'data/e2e-files/backups';
process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.EMBEDDED_PG_PASSWORD = 'pbd-e2e';
await ensureDatabase({ dataDir: 'data/pg-e2e', port: 54332, dbName: 'pbd_e2e' });
const { q, migrate, closePool } = await import('../server/src/db.js');
await q('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
await migrate();
const { seed } = await import('../server/src/scripts/seed.js');
await seed();
await closePool();
if (!fs.existsSync(path.join(ROOT, 'web', 'out', 'index.html'))) {
  const r = spawnSync('npm', ['run', 'build', '-w', 'web'], { cwd: ROOT, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(1);
}
const { boot } = await import('../server/src/index.js');
await boot();
const stop = async () => { await stopDatabase(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
