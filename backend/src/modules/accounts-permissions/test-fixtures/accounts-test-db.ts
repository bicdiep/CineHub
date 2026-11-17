import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';

const schemaSql = readFileSync(new URL('./accounts-schema.sql', import.meta.url), 'utf8');

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

export interface TestDb {
  pool: pg.Pool;
  drop(): Promise<void>;
}

/** Random isolated schema; only that schema is dropped. Refuses databases not named *test*. */
export async function createTestDb(): Promise<TestDb> {
  const url = new URL(TEST_DATABASE_URL!);
  if (!url.pathname.toLowerCase().includes('test'))
    throw new Error('TEST_DATABASE_URL must point to a database whose name contains "test"');
  const schema = `accounts_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new pg.Pool({
    connectionString: TEST_DATABASE_URL,
    options: `-c search_path=${schema}`,
    max: 5,
  });
  await pool.query(schemaSql);
  return {
    pool,
    async drop() {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}
