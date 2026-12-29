// One command: `npm start`
//  - creates .env (random secrets) on first run
//  - starts bundled PostgreSQL if DATABASE_URL is empty
//  - migrates + seeds demo data (3 sites) on an empty database
//  - builds the web app if not built yet, then serves web + API on PORT (default 4000)
// Flags: --dev (Next.js dev server on :3000 + API on :4000), --seed-only, --rebuild
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ensureEnvFile, ensureDatabase, stopDatabase, ROOT } from './db-bootstrap.js';

const args = new Set(process.argv.slice(2));
ensureEnvFile();
if (args.has('--dev')) { process.env.NODE_ENV = 'development'; process.env.CORS_ORIGIN = 'http://localhost:3000'; process.env.COOKIE_SECURE = 'false'; }
await ensureDatabase();

const { migrate, closePool } = await import('../server/src/db.js');
const { seed } = await import('../server/src/scripts/seed.js');
await migrate();
const s = await seed();
if (!s.skipped) console.log('[setup] demo data seeded — see README for default logins');
if (args.has('--seed-only')) { await closePool(); await stopDatabase(); process.exit(0); }

const webOut = path.join(ROOT, 'web', 'out');
if (!args.has('--dev') && (args.has('--rebuild') || !fs.existsSync(path.join(webOut, 'index.html')))) {
  console.log('[setup] building web app (first run takes ~1-2 min)...');
  const r = spawnSync('npm', ['run', 'build', '-w', 'web'], { cwd: ROOT, stdio: 'inherit', shell: true });
  if (r.status !== 0) { console.error('Web build failed'); process.exit(1); }
}
await closePool();

const { boot } = await import('../server/src/index.js');
let srv;
try { srv = await boot(); } catch (e) { console.error(`
[error] ${e.message}
`); await stopDatabase(); process.exit(1); }
let dev;
if (args.has('--dev')) dev = spawn('npm', ['run', 'dev', '-w', 'web'], { cwd: ROOT, stdio: 'inherit', shell: true });

const shutdown = async () => {
  console.log('\n[server] shutting down...');
  dev?.kill();
  srv.close();
  await closePool().catch(() => {});
  await stopDatabase();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
