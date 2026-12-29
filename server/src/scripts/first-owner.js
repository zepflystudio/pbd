// Empty database → create the owner login. Password: OWNER_INITIAL_PASSWORD, else random and printed once.
import { one, tx } from '../db.js';
import { insertRow } from '../lib/crud.js';
import { hashPassword, randomToken, passwordProblem } from '../lib/crypto.js';
import { config } from '../config.js';

export async function createFirstOwner() {
  if ((await one('SELECT COUNT(*)::int n FROM users')).n > 0) return { skipped: true };
  const given = process.env.OWNER_INITIAL_PASSWORD;
  const password = given || `Pbd-${randomToken(9)}7`;
  const prob = passwordProblem(password, 'owner');
  if (prob) throw new Error(`OWNER_INITIAL_PASSWORD: ${prob}`);
  const { name, address, gstin, owner } = config.company;
  await tx(async (db) => {
    await insertRow(db, 'users', { username: 'owner', name: owner, role: 'owner', password_hash: await hashPassword(password) });
    await db.q(`INSERT INTO settings (key, value) VALUES ('company', $1) ON CONFLICT DO NOTHING`, [JSON.stringify({ name, address, gstin, owner })]);
  });
  console.log(given ? '[setup] owner login created (password from OWNER_INITIAL_PASSWORD)' : `[setup] owner login created — username: owner, password: ${password} (change it after login)`);
  return { username: 'owner', password };
}
