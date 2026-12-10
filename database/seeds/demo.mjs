// CineHub database seed. Run from the repository root:
//   node --env-file=.env database/seeds/demo.mjs --admin-only   -> the Administrator account only
//   node --env-file=.env database/seeds/demo.mjs                -> the full demo data set
// See database/seeds/README.md.
import console from 'node:console';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { URL } from 'node:url';
import bcrypt from 'bcrypt';
import pg from 'pg';

const { Client } = pg;
const { fetch, AbortSignal } = globalThis;
const ADMIN_EMAIL = 'admin@scrum84.example.test';

function setting(name) {
  return process.env[name]?.trim() || '';
}

/** One password for every seeded account, stored only as a bcrypt hash (NFR4). */
async function passwordHash() {
  const password = process.env.CINEHUB_DEMO_PASSWORD ?? '';
  if (password.length < 8)
    throw new Error(
      'Set CINEHUB_DEMO_PASSWORD to the password of the seeded accounts (8+ characters).',
    );
  return bcrypt.hash(password, 10);
}

/**
 * The poster of each film as a public URL of the Supabase bucket. A file that is not in the bucket
 * yet is copied there from `poster_source` when the service key is set; without Supabase the
 * source URL is used as it is.
 */
async function resolvePosters(films) {
  const url = setting('SUPABASE_URL').replace(/\/+$/, '');
  const key = setting('SUPABASE_SERVICE_ROLE_KEY');
  const bucket = setting('SUPABASE_POSTER_BUCKET') || 'posters';
  const posters = {};
  for (const film of films) {
    posters[film.title] = film.poster_source;
    if (!url) continue;
    const file = encodeURIComponent(film.poster_file);
    const publicUrl = `${url}/storage/v1/object/public/${bucket}/${file}`;
    const found = await fetch(publicUrl, { method: 'HEAD', signal: AbortSignal.timeout(15000) })
      .then((r) => r.ok)
      .catch(() => false);
    if (found) {
      posters[film.title] = publicUrl;
      continue;
    }
    if (!key) {
      console.warn(`Poster not in the bucket, using the source link: ${film.poster_file}`);
      continue;
    }
    try {
      const source = await fetch(film.poster_source, { signal: AbortSignal.timeout(20000) });
      const type = source.headers.get('content-type') ?? '';
      if (!source.ok || !/^image\/(jpeg|png)/.test(type))
        throw new Error(`HTTP ${source.status} ${type}`);
      const upload = await fetch(`${url}/storage/v1/object/${bucket}/${file}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${key}`,
          apikey: key,
          'content-type': type,
          'x-upsert': 'true',
        },
        body: new Uint8Array(await source.arrayBuffer()),
        signal: AbortSignal.timeout(30000),
      });
      if (!upload.ok) throw new Error(`upload HTTP ${upload.status} ${await upload.text()}`);
      posters[film.title] = publicUrl;
      console.log(`Poster uploaded to the bucket: ${film.poster_file}`);
    } catch (error) {
      console.warn(
        `Could not copy ${film.poster_file} to the bucket (${error.message}); using the source link.`,
      );
    }
  }
  return posters;
}

async function main() {
  if (process.env.NODE_ENV === 'production' || setting('CINEHUB_ALLOW_DEMO_SEED') !== '1') {
    throw new Error('Seeding requires CINEHUB_ALLOW_DEMO_SEED=1 and a non-production environment.');
  }
  const connectionString = setting('DATABASE_URL');
  if (!connectionString) throw new Error('Set DATABASE_URL to the migrated database.');
  const adminOnly = process.argv.includes('--admin-only');
  const build2 = process.argv.includes('--build-2');
  if (adminOnly && build2) throw new Error('Choose --admin-only or --build-2, not both.');
  const hash = await passwordHash();
  const passwords = { '*': hash };
  if (build2) {
    // Compatibility login fixtures for the preserved PA4/master cases. No fixed password in Git.
    for (const [name, emails] of [
      ['CUSTOMER', ['customer@cinehub.vn']],
      ['ADMIN', ['admin@cinehub.vn']],
      [
        'DISTRIBUTOR',
        ['distributor@cinehub.vn', 'pending_dist@cinehub.vn', 'rejected_dist@cinehub.vn'],
      ],
    ]) {
      const value = process.env['CINEHUB_DEMO_' + name + '_PASSWORD'];
      if (value !== undefined && value.length < 8)
        throw new Error('CINEHUB_DEMO_' + name + '_PASSWORD must have at least 8 characters.');
      const roleHash = value === undefined ? hash : await bcrypt.hash(value, 10);
      for (const email of emails) passwords[email] = roleHash;
    }
  }
  // Posters are copied to the bucket before the transaction opens, so no connection waits on the network.
  const films = adminOnly
    ? []
    : JSON.parse(await readFile(new URL('./movies-source.json', import.meta.url), 'utf8'));
  const posters = adminOnly ? {} : await resolvePosters(films);
  const sql = adminOnly ? '' : await readFile(new URL('./demo.sql', import.meta.url), 'utf8');

  const build2Sql = build2 ? await readFile(new URL('./build2.sql', import.meta.url), 'utf8') : '';

  const client = new Client({ connectionString });
  try {
    await client.connect();
    await client.query('BEGIN');
    if (adminOnly) {
      const { rowCount } = await client.query(
        `INSERT INTO users (role, full_name, email, password_hash, status)
         VALUES ('ADMIN', 'Demo Administrator', $1, $2, 'ACTIVE')
         ON CONFLICT (lower(email)) DO NOTHING`,
        [ADMIN_EMAIL, hash],
      );
      await client.query('COMMIT');
      console.log(
        rowCount
          ? `Administrator created: ${ADMIN_EMAIL}`
          : `Administrator already exists: ${ADMIN_EMAIL}`,
      );
      return;
    }

    await client.query("SELECT set_config('cinehub_demo.passwords', $1, true)", [
      JSON.stringify(passwords),
    ]);
    await client.query("SELECT set_config('cinehub_demo.films', $1, true)", [
      JSON.stringify(films),
    ]);
    await client.query("SELECT set_config('cinehub_demo.posters', $1, true)", [
      JSON.stringify(posters),
    ]);
    await client.query("SELECT set_config('cinehub_demo.build2', $1, true)", [build2 ? '1' : '0']);
    await client.query(sql);
    if (build2) await client.query(build2Sql);
    await client.query('COMMIT');
    console.log(
      build2
        ? 'CineHub build-2 seed complete (SCRUM-152).'
        : 'CineHub demo seed complete (SCRUM-84).',
    );
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('Seed failed:', error.message);
  if (error.code) console.error('Error code:', error.code);
  process.exitCode = 1;
});
