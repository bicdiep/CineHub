import console from 'node:console';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { URL } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const hashVars = {
  admin: 'CINEHUB_DEMO_ADMIN_HASH',
  'customer-a': 'CINEHUB_DEMO_CUSTOMER_A_HASH',
  'customer-b': 'CINEHUB_DEMO_CUSTOMER_B_HASH',
  distributor: 'CINEHUB_DEMO_DISTRIBUTOR_HASH',
};

async function main() {
  if (process.env.NODE_ENV === 'production' || process.env.CINEHUB_ALLOW_DEMO_SEED !== '1') {
    throw new Error(
      'Demo seeds require CINEHUB_ALLOW_DEMO_SEED=1 and a non-production environment.',
    );
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new Error('Set DATABASE_URL explicitly to the migrated demo database.');

  const hashes = Object.fromEntries(
    Object.entries(hashVars).map(([login, name]) => {
      const hash = process.env[name]?.replace(/^\$2y\$/, () => '$2b$');
      if (!hash || !/^\$2[ab]\$(?:1[0-9]|2[0-9]|3[01])\$[./A-Za-z0-9]{53}$/.test(hash)) {
        throw new Error(`Set ${name} to a bcrypt hash with cost 10 or higher.`);
      }
      return [login, hash];
    }),
  );

  const sql = await readFile(new URL('./demo.sql', import.meta.url), 'utf8');
  const client = new Client({ connectionString });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query("SELECT set_config('cinehub_demo.passwords', $1, true)", [
      JSON.stringify(hashes),
    ]);
    // Optional: another public bucket for the demo posters (default in demo.sql).
    const posterBase = process.env.CINEHUB_DEMO_POSTER_BASE_URL?.trim();
    if (posterBase) {
      await client.query("SELECT set_config('cinehub_demo.poster_base', $1, true)", [
        posterBase.replace(/\/*$/, '/'),
      ]);
    }
    await client.query(sql);
    await client.query('COMMIT');
    console.log('CineHub demo seed complete (SCRUM-84).');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('Demo seed failed:', error.message);
  if (error.code) console.error('Error code:', error.code);
  process.exitCode = 1;
});
