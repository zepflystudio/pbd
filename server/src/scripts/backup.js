// `npm run backup` — take a backup now (same format as the daily automatic backup).
import { ensureEnvFile, ensureDatabase, stopDatabase } from '../../../scripts/db-bootstrap.js';
ensureEnvFile();
await ensureDatabase();
const { runBackup } = await import('../services/backup.js');
const { closePool } = await import('../db.js');
const r = await runBackup({ reason: 'cli' });
console.log('Backup written:', r);
await closePool(); await stopDatabase();
