// Empty database → create the owner login. Password: OWNER_INITIAL_PASSWORD, else random and printed once.
// INITIAL_PASSWORDS='{"manager":"...","accountant":"...","munshi":"..."}' also creates one login per role listed.
import { one, tx } from '../db.js';
import { insertRow } from '../lib/crud.js';
import { hashPassword, randomToken, passwordProblem } from '../lib/crypto.js';
import { config } from '../config.js';

const STAFF = { manager: 'Manager', accountant: 'Accountant', munshi: 'Munshi' };

function staffPasswords() {
  if (!process.env.INITIAL_PASSWORDS) return [];
  let given;
  try { given = JSON.parse(process.env.INITIAL_PASSWORDS); } catch { throw new Error('INITIAL_PASSWORDS: valid JSON nahi hai'); }
  return Object.entries(given).map(([role, password]) => {
    if (!STAFF[role]) throw new Error(`INITIAL_PASSWORDS: unknown role ${role}`);
    const prob = passwordProblem(password, role);
    if (prob) throw new Error(`INITIAL_PASSWORDS ${role}: ${prob}`);
    return [role, password];
  });
}

export async function createFirstOwner() {
  if ((await one('SELECT COUNT(*)::int n FROM users')).n > 0) return { skipped: true };
  const given = process.env.OWNER_INITIAL_PASSWORD;
  const password = given || `Pbd-${randomToken(9)}7`;
  const prob = passwordProblem(password, 'owner');
  if (prob) throw new Error(`OWNER_INITIAL_PASSWORD: ${prob}`);
  const staff = staffPasswords();
  const { name, address, gstin, owner } = config.company;
  await tx(async (db) => {
    await insertRow(db, 'users', { username: 'owner', name: owner, role: 'owner', password_hash: await hashPassword(password) });
    for (const [role, pw] of staff) await insertRow(db, 'users', { username: role, name: STAFF[role], role, password_hash: await hashPassword(pw) });
    await db.q(`INSERT INTO settings (key, value) VALUES ('company', $1) ON CONFLICT DO NOTHING`, [JSON.stringify({ name, address, gstin, owner })]);
  });
  console.log(given ? '[setup] owner login created (password from OWNER_INITIAL_PASSWORD)' : `[setup] owner login created — username: owner, password: ${password} (change it after login)`);
  if (staff.length) console.log(`[setup] logins created: ${staff.map(([r]) => r).join(', ')} (passwords from INITIAL_PASSWORDS)`);
  return { username: 'owner', password };
}
