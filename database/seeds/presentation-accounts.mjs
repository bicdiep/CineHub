// Opt-in demo identity overlay. Run AFTER demo.mjs --build-2, not instead of it.
import { readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import console from 'node:console';
import { URL } from 'node:url';
import pg from 'pg';

const accounts = JSON.parse(
  await readFile(new URL('./presentation-accounts.json', import.meta.url), 'utf8'),
);
const counts = Object.fromEntries(
  ['CUSTOMER', 'DISTRIBUTOR', 'ADMIN'].map((role) => [
    role,
    accounts.filter((a) => a.role === role).length,
  ]),
);
if (
  accounts.length !== 28 ||
  counts.CUSTOMER !== 16 ||
  counts.DISTRIBUTOR !== 8 ||
  counts.ADMIN !== 4 ||
  new Set(accounts.map((a) => a.email)).size !== 28
)
  throw new Error('Invalid 28-account manifest');
const apply = process.argv.includes('--apply');
if (process.env.NODE_ENV === 'production' || process.env.CINEHUB_ALLOW_DEMO_SEED !== '1')
  throw new Error('Requires a non-production demo DB and CINEHUB_ALLOW_DEMO_SEED=1');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const reportArg = process.argv.find((a) => a.startsWith('--report='));
try {
  await client.connect();
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(84,67)');
  const old = await client.query(
    'SELECT id::text,email,role,full_name,phone,status,password_hash FROM users WHERE lower(email)=ANY($1::text[]) FOR UPDATE',
    [accounts.flatMap((a) => [a.email, a.legacyEmail].filter(Boolean))],
  );
  const byEmail = new Map(old.rows.map((u) => [u.email.toLowerCase(), u]));
  const templates = {};
  const plan = accounts.map((a) => {
    const source = a.legacyEmail && byEmail.get(a.legacyEmail),
      target = byEmail.get(a.email);
    if (source && target)
      throw new Error(`Both old and new emails exist: ${a.key}. Refusing to merge accounts.`);
    const user = source || target;
    if (target && target.full_name !== a.name)
      throw new Error(`Target email belongs to another identity: ${a.key}`);
    if (a.legacyEmail && !user) throw new Error(`Required build-2 fixture missing: ${a.key}`);
    if (user && (user.role !== a.role || user.status !== 'ACTIVE'))
      throw new Error(`Role/status mismatch: ${a.key}`);
    if (user && !templates[a.role]) templates[a.role] = user;
    return { a, user };
  });
  if (Object.keys(templates).length !== 3) throw new Error('Missing role password templates');
  const receipt = { applied: apply, counts, before: [], accounts: [] };
  for (const { a, user } of plan) {
    let id = user?.id;
    let profile = null;
    if (a.role === 'DISTRIBUTOR') {
      profile = (await client.query('SELECT * FROM distributor_profiles WHERE user_id=$1', [id]))
        .rows[0];
      if (!profile) throw new Error(`Missing distributor profile: ${a.key}`);
    }
    if (apply) {
      if (user) {
        receipt.before.push({
          id,
          email: user.email,
          name: user.full_name,
          company: profile?.company_name,
          representative: profile?.representative_name,
        });
        await client.query('UPDATE users SET email=$1,full_name=$2 WHERE id=$3', [
          a.email,
          a.name,
          id,
        ]);
      } else {
        // New fixture users inherit their role's existing demo password hash. No existing password changes.
        id = (
          await client.query(
            "INSERT INTO users(role,full_name,email,password_hash,status) VALUES($1,$2,$3,$4,'ACTIVE') RETURNING id::text",
            [a.role, a.name, a.email, templates[a.role].password_hash],
          )
        ).rows[0].id;
      }
      if (profile)
        await client.query(
          'UPDATE distributor_profiles SET company_name=$1,representative_name=$2 WHERE user_id=$3',
          [a.company, a.name, id],
        );
    }
    receipt.accounts.push({
      key: a.key,
      id: id || null,
      role: a.role,
      name: a.name,
      email: a.email,
      company: a.company || null,
      approvalStatus: profile?.approval_status || null,
      action: user
        ? user.email === a.email && user.full_name === a.name
          ? 'retained'
          : 'updated'
        : 'created',
      passwordSource: user ? 'preserved' : templates[a.role].email,
    });
  }
  if (apply) {
    const verified = await client.query(
      'SELECT id::text,email,role,password_hash,status FROM users WHERE lower(email)=ANY($1::text[])',
      [accounts.map((a) => a.email)],
    );
    if (verified.rowCount !== 28) throw new Error('Final account count mismatch');
    for (const { a, user } of plan)
      if (user) {
        const after = verified.rows.find((u) => u.email === a.email);
        if (
          after.id !== user.id ||
          after.password_hash !== user.password_hash ||
          after.role !== user.role ||
          after.status !== user.status
        )
          throw new Error(`Invariant failed: ${a.key}`);
      }
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  if (reportArg)
    await writeFile(reportArg.slice('--report='.length), JSON.stringify(receipt, null, 2));
  console.log(
    JSON.stringify({
      applied: apply,
      counts,
      actions: receipt.accounts.reduce(
        (c, a) => ({ ...c, [a.action]: (c[a.action] || 0) + 1 }),
        {},
      ),
    }),
  );
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('Demo identity update failed:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
