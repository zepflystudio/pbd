// Going live. Run inside the deployed app (DATABASE_URL set):
//   NEW_PASSWORDS='{"owner":"...","manager":"..."}' node server/src/scripts/go-live.js passwords
//   node server/src/scripts/go-live.js clear --yes      wipes ALL business data; keeps logins, company details, alert rules
// `clear` always writes a backup first and stops if that fails.
import { pathToFileURL } from 'node:url';
import { tx, many, closePool } from '../db.js';
import { hashPassword, passwordProblem } from '../lib/crypto.js';
import { runBackup, TABLES } from '../services/backup.js';

const KEEP = new Set(['settings', 'users', 'automation_rules']);

export async function setPasswords(map) {
  for (const [u, p] of Object.entries(map)) { const prob = passwordProblem(p, u); if (prob) throw new Error(`${u}: ${prob}`); }
  await tx(async (db) => {
    for (const [u, p] of Object.entries(map)) {
      const r = await db.one('UPDATE users SET password_hash=$2, failed_logins=0, locked_until=NULL WHERE username=$1 RETURNING id', [u, await hashPassword(p)]);
      if (!r) throw new Error(`no such user: ${u}`);
      await db.q('DELETE FROM sessions WHERE user_id=$1', [r.id]);
    }
  });
  return Object.keys(map);
}

export async function clearData() {
  const backup = await runBackup({ reason: 'before go-live clear' });
  await tx(async (db) => {
    await db.q('UPDATE users SET employee_id=NULL, phone=NULL');
    await db.q(`DELETE FROM settings WHERE key='owner_whatsapp'`); // demo number: must not receive real alerts
    await db.q('DELETE FROM idempotency_keys');
    await db.q('UPDATE trade_docs SET source_id=NULL, against_id=NULL');
    for (const t of [...TABLES].reverse()) if (!KEEP.has(t)) await db.q(`DELETE FROM "${t}"`);
    const seqs = await db.many(`SELECT table_name, pg_get_serial_sequence('"' || table_name || '"', column_name) AS seq FROM information_schema.columns WHERE table_schema='public' AND column_default LIKE 'nextval%'`);
    for (const s of seqs) if (s.seq && !KEEP.has(s.table_name) && s.table_name !== 'sessions') await db.q('SELECT setval($1, 1, false)', [s.seq]);
  });
  return backup;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, yes] = process.argv.slice(2);
  try {
    if (cmd === 'passwords') console.log('passwords changed:', (await setPasswords(JSON.parse(process.env.NEW_PASSWORDS || '{}'))).join(', '));
    else if (cmd === 'clear' && yes === '--yes') {
      console.log('backup:', (await clearData()).file);
      for (const t of TABLES) { const n = (await many(`SELECT COUNT(*)::int n FROM "${t}"`))[0].n; if (n) console.log(t, n); }
    } else console.log('usage: go-live.js passwords | clear --yes');
  } catch (e) { console.error('FAILED:', e.message); process.exitCode = 1; }
  await closePool();
}
