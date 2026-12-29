// `npm run restore -- data/backups/pbd-backup-XXXX.json.gz [--yes]`
// Replaces ALL current data with the backup. A safety backup of the current data is taken first.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { ensureEnvFile, ensureDatabase, stopDatabase, ROOT } from '../../../scripts/db-bootstrap.js';

const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!file) { console.error('Usage: npm run restore -- <backup-file.json.gz> [--yes]'); process.exit(1); }
const fp = path.resolve(ROOT, file);
if (!fs.existsSync(fp)) { console.error('File not found:', fp); process.exit(1); }
if (!process.argv.includes('--yes')) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ans = await rl.question(`This will REPLACE all data with ${path.basename(fp)}. Type YES to continue: `);
  rl.close();
  if (ans.trim() !== 'YES') { console.log('Cancelled'); process.exit(0); }
}
ensureEnvFile();
await ensureDatabase();
const { migrate, closePool } = await import('../db.js');
const { runBackup, restoreBackup } = await import('../services/backup.js');
await migrate();
const safety = await runBackup({ reason: 'pre-restore' });
console.log('Safety backup of current data:', safety.file);
const r = await restoreBackup(fp);
console.log('Restored backup from', r.created_at);
console.table(r.restored);
await closePool(); await stopDatabase();
