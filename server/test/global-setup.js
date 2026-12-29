// Starts the bundled PostgreSQL on a separate port with a throw-away test database, migrated + seeded.
import { ensureDatabase, stopDatabase } from '../../scripts/db-bootstrap.js';
import crypto from 'node:crypto';

export default async function setup({ provide }) {
  process.env.NODE_ENV = 'test';
  process.env.SKIP_ENV_FILE = '1';
  process.env.EMBEDDED_PG_PASSWORD = 'pbd-test';
  process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');
  if (!process.env.TEST_DATABASE_URL) {
    await ensureDatabase({ dataDir: 'data/pg-test', port: 54331, dbName: 'pbd_test' });
  } else process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const { q, migrate, closePool } = await import('../src/db.js');
  await q('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  const { seed } = await import('../src/scripts/seed.js');
  await seed();
  await closePool();
  provide('databaseUrl', process.env.DATABASE_URL);
  provide('encryptionKey', process.env.ENCRYPTION_KEY);
  return async () => { await stopDatabase(); };
}
