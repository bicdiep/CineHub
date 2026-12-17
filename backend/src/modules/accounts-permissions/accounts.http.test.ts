import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createAccountsModule } from './accounts.module.js';
import type { AccountsModule } from './accounts.module.js';
import { PgAccountsRepository } from './accounts.repository.js';
import { AccountsService } from './accounts.service.js';
import type { AccountsConfig, SessionRevocationHook } from './accounts.types.js';
import { createTestDb, TEST_DATABASE_URL } from './test-fixtures/accounts-test-db.js';
import type { TestDb } from './test-fixtures/accounts-test-db.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'CorrectHorse1!'; // satisfies the UC01 A2 strength rule
const config: AccountsConfig = {
  jwtSecret: 'j'.repeat(40),
  jwtIssuer: 'cinehub-test',
  jwtAudience: 'cinehub-web',
  csrfSecret: 'c'.repeat(40),
  sessionTtlSeconds: 3600,
  bcryptCost: 4, // fastest legal bcrypt cost; production uses BCRYPT_COST from the environment
};

class RecordingHook implements SessionRevocationHook {
  calls: string[] = [];
  fail = false;
  async releaseHoldsOfSession(jti: string): Promise<void> {
    this.calls.push(jti);
    if (this.fail) throw new Error('hook failure');
  }
}

interface CallOptions {
  body?: unknown;
  cookie?: string;
  csrf?: string;
  origin?: string | null;
}

describe(
  'Accounts: registration, login/logout, session expiry, role checks',
  { skip: !TEST_DATABASE_URL },
  () => {
    let db: TestDb;
    let mod: AccountsModule;
    let server: Server;
    let base: string;
    const hook = new RecordingHook();

    before(async () => {
      db = await createTestDb();
      mod = createAccountsModule({
        pool: db.pool,
        config,
        allowedOrigins: [ORIGIN],
        secureCookies: false,
        revocation: hook,
      });
      const app = express();
      app.use('/api/v1/auth', mod.router);
      // Probe routes stand in for real role-protected endpoints of other modules.
      for (const [path, role] of [
        ['customer', 'CUSTOMER'],
        ['distributor', 'DISTRIBUTOR'],
        ['admin', 'ADMIN'],
      ] as const)
        app.get(`/__probe/${path}`, mod.authenticate, mod.requireRole(role), (req, res) => {
          res.json({ ok: true, userId: req.auth!.userId });
        });
      app.use(mod.errorHandler);
      server = app.listen(0);
      await new Promise((resolve) => server.once('listening', resolve));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(async () => {
      server.close();
      await db.drop();
    });

    beforeEach(async () => {
      await db.pool.query('TRUNCATE users RESTART IDENTITY CASCADE');
      hook.calls = [];
      hook.fail = false;
    });

    async function call(method: string, path: string, o: CallOptions = {}) {
      const headers: Record<string, string> = {};
      if (o.body !== undefined) headers['content-type'] = 'application/json';
      if (o.cookie) headers.cookie = o.cookie;
      if (o.csrf) headers['x-csrf-token'] = o.csrf;
      const origin = o.origin === undefined ? ORIGIN : o.origin;
      if (origin) headers.origin = origin;
      const res = await fetch(base + path, {
        method,
        headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
      });
      const text = await res.text();
      const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
      return {
        status: res.status,
        body: isJson ? JSON.parse(text) : undefined,
        headers: res.headers,
      };
    }

    const registerCustomer = (email = 'cus@example.com', password = PASSWORD) =>
      call('POST', '/api/v1/auth/register/customer', {
        body: {
          email,
          password,
          confirmPassword: password, // Bổ sung xác nhận mật khẩu khớp với password
          fullName: 'Test Customer',
          phone: '0912345678', // Bổ sung số điện thoại theo yêu cầu schema mới
        },
      });
    const distributorBody = (over: Record<string, unknown> = {}) => ({
      email: 'dist@example.com',
      password: PASSWORD,
      confirmPassword: PASSWORD, // Bổ sung xác nhận mật khẩu
      fullName: 'Nguyen Van A',
      phone: '0912345678', // Bổ sung số điện thoại bắt buộc cho distributor
      companyName: 'Acme Films',
      representativeName: 'Nguyen Van A',
      taxCode: '0312345678',
      ...over,
    });
    const registerDistributor = (over: Record<string, unknown> = {}) =>
      call('POST', '/api/v1/auth/register/distributor', { body: distributorBody(over) });

    async function login(email: string, password = PASSWORD) {
      const res = await call('POST', '/api/v1/auth/login', { body: { email, password } });
      const setCookie = res.headers.getSetCookie()[0];
      return {
        res,
        setCookie,
        cookie: setCookie?.split(';')[0] ?? '',
        csrf: res.body?.csrfToken as string,
      };
    }

    async function seedAdmin(email = 'admin@example.com') {
      await db.pool.query(
        `INSERT INTO users(email,full_name,password_hash,role) VALUES($1,'Administrator',$2,'ADMIN')`,
        [email, await bcrypt.hash(PASSWORD, 4)],
      );
    }

    async function expectProbes(cookie: string, allowed: 'customer' | 'distributor' | 'admin') {
      for (const probe of ['customer', 'distributor', 'admin'] as const) {
        const res = await call('GET', `/__probe/${probe}`, { cookie });
        assert.equal(res.status, probe === allowed ? 200 : 403, `${allowed} -> /${probe}`);
      }
    }

    // ------------------------------------------------------------------------ Customer
    describe('Customer', () => {
      test('registers, logs in, and only reaches customer endpoints', async () => {
        const reg = await registerCustomer('Cus@Example.com');
        assert.equal(reg.status, 201);
        assert.equal(reg.body.user.role, 'CUSTOMER');
        assert.equal(reg.body.user.email, 'cus@example.com'); // normalised
        assert.equal(JSON.stringify(reg.body).includes('password'), false);

        const { res, cookie } = await login('cus@example.com');
        assert.equal(res.status, 200);
        assert.equal(res.body.user.role, 'CUSTOMER');
        assert.equal(res.body.distributorStatus, null);
        assert.equal(JSON.stringify(res.body).includes('password'), false);
        await expectProbes(cookie, 'customer');

        const me = await call('GET', '/api/v1/auth/me', { cookie });
        assert.equal(me.status, 200);
        assert.equal(me.body.role, 'CUSTOMER');
      });

      test('rejects a body that tries to choose its own role or status', async () => {
        for (const extra of [{ role: 'ADMIN' }, { status: 'ACTIVE' }]) {
          const res = await call('POST', '/api/v1/auth/register/customer', {
            body: { email: 'evil@example.com', password: PASSWORD, fullName: 'Evil', ...extra },
          });
          assert.equal(res.status, 400);
          assert.equal(res.body.error.code, 'VALIDATION_FAILED');
        }
        const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM users');
        assert.equal(rows[0].n, 0);
      });

      test('duplicate e-mail (case-insensitive) -> 409', async () => {
        assert.equal((await registerCustomer('dup@example.com')).status, 201);
        const again = await registerCustomer('DUP@example.com');
        assert.equal(again.status, 409);
        assert.equal(again.body.error.code, 'EMAIL_ALREADY_REGISTERED');
      });

      test('missing or blank full name -> 400', async () => {
        for (const body of [
          { email: 'n1@example.com', password: PASSWORD },
          { email: 'n2@example.com', password: PASSWORD, fullName: '   ' },
        ]) {
          const res = await call('POST', '/api/v1/auth/register/customer', { body });
          assert.equal(res.status, 400);
          // Sửa dòng dưới đây để kiểm tra đúng các trường bị thiếu do Zod trả về
          assert.deepEqual(
            res.body.error.fields.sort(),
            ['confirmPassword', 'fullName', 'phone'].sort(),
          );
        }
      });

      test('stores the full name and stamps last_login_at on login', async () => {
        await registerCustomer();
        const before = await db.pool.query('SELECT full_name,last_login_at FROM users');
        assert.equal(before.rows[0].full_name, 'Test Customer');
        assert.equal(before.rows[0].last_login_at, null);
        await login('cus@example.com');
        const after = await db.pool.query('SELECT last_login_at FROM users');
        assert.notEqual(after.rows[0].last_login_at, null);
      });

      // B001 (TC-UC01-08): UC01 A2 needs 8+ characters, 1 uppercase, 1 number and 1 special character.
      test('a password that breaks one strength rule at a time -> 400 on both register routes', async () => {
        for (const [n, weak] of ['Test@12', 'test@1234', 'Test@abcd', 'Test1234'].entries()) {
          const customer = await registerCustomer(`weak${n}@example.com`, weak);
          assert.equal(customer.status, 400, `customer: ${weak}`);
          assert.deepEqual(customer.body.error.fields, ['password'], `customer: ${weak}`);
          const distributor = await call('POST', '/api/v1/auth/register/distributor', {
            body: {
              email: `weak-d${n}@example.com`,
              password: weak,
              confirmPassword: weak,
              fullName: 'Weak Distributor',
              phone: '0912345678',
              companyName: 'Weak Films',
              representativeName: 'Weak Rep',
              taxCode: '0400000009-001',
            },
          });
          assert.equal(distributor.status, 400, `distributor: ${weak}`);
        }
        const users = await db.pool.query('SELECT count(*)::int AS n FROM users');
        assert.equal(users.rows[0].n, 0);
        assert.equal((await registerCustomer('strong@example.com', 'Test@1234')).status, 201);
      });

      test('weak, over-long (>72 bytes) and malformed credentials -> 400', async () => {
        assert.equal((await registerCustomer('a@example.com', 'short')).status, 400);
        assert.equal((await registerCustomer('b@example.com', 'x'.repeat(73))).status, 400);
        assert.equal((await registerCustomer('not-an-email')).status, 400);
        const res = await fetch(`${base}/api/v1/auth/register/customer`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN },
          body: '{bad json',
        });
        assert.equal(res.status, 400);
      });
    });

    // ------------------------------------------------------------------------ Distributor
    describe('Distributor', () => {
      test('registers as PENDING_APPROVAL, logs in, and only reaches distributor endpoints', async () => {
        const reg = await registerDistributor();
        assert.equal(reg.status, 201);
        assert.equal(reg.body.user.role, 'DISTRIBUTOR');
        assert.equal(reg.body.distributorStatus, 'PENDING_APPROVAL');

        const { res, cookie } = await login('dist@example.com');
        assert.equal(res.body.distributorStatus, 'PENDING_APPROVAL');
        await expectProbes(cookie, 'distributor');

        const me = await call('GET', '/api/v1/auth/me', { cookie });
        assert.equal(me.body.distributorStatus, 'PENDING_APPROVAL');
      });

      test('approval status is read live from the database via DistributorStatusService in caller tx', async () => {
        const reg = await registerDistributor();
        const distId = String(reg.body.user.id);
        await seedAdmin('reviewer@example.com');
        const adminRow = await db.pool.query<{ id: string }>(
          `SELECT id::text AS id FROM users WHERE lower(email) = 'reviewer@example.com'`,
        );
        const reviewerId = adminRow.rows[0]!.id;

        const { cookie } = await login('dist@example.com');
        const tx = await db.pool.connect();
        try {
          await tx.query('BEGIN');
          const updated = await mod.distributorStatusService.setDistributorStatus(
            distId,
            'APPROVE',
            reviewerId,
            null,
            tx,
          );
          assert.equal(updated.approvalStatus, 'ACTIVE');
          assert.ok(updated.reviewedAt instanceof Date);
          await tx.query('COMMIT');
        } finally {
          tx.release();
        }

        const me = await call('GET', '/api/v1/auth/me', { cookie });
        assert.equal(me.body.distributorStatus, 'ACTIVE');
      });

      // PA4-B001 (TC-UC02-05, UC02 A2): a rejected Distributor must be able to read the reason.
      test('login and /auth/me return the rejection reason only while the account is REJECTED', async () => {
        const reg = await registerDistributor();
        const distId = String(reg.body.user.id);
        await seedAdmin('reviewer2@example.com');
        const reviewerId = (
          await db.pool.query<{ id: string }>(
            `SELECT id::text AS id FROM users WHERE lower(email) = 'reviewer2@example.com'`,
          )
        ).rows[0]!.id;

        const pending = await login('dist@example.com');
        assert.equal(pending.res.body.distributorRejectionReason, null);

        const tx = await db.pool.connect();
        try {
          await tx.query('BEGIN');
          await mod.distributorStatusService.setDistributorStatus(
            distId,
            'REJECT',
            reviewerId,
            'Tax code could not be verified',
            tx,
          );
          await tx.query('COMMIT');
        } finally {
          tx.release();
        }

        const rejected = await login('dist@example.com');
        assert.equal(rejected.res.body.distributorStatus, 'REJECTED');
        assert.equal(
          rejected.res.body.distributorRejectionReason,
          'Tax code could not be verified',
        );
        // Same session as before the review: /auth/me reads the live database state.
        const me = await call('GET', '/api/v1/auth/me', { cookie: pending.cookie });
        assert.equal(me.body.distributorStatus, 'REJECTED');
        assert.equal(me.body.distributorRejectionReason, 'Tax code could not be verified');
      });

      test('stores the profile fields required by the schema', async () => {
        await registerDistributor();
        const { rows } = await db.pool.query(
          'SELECT company_name,representative_name,tax_code,approval_status FROM distributor_profiles',
        );
        assert.deepEqual(rows[0], {
          company_name: 'Acme Films',
          representative_name: 'Nguyen Van A',
          tax_code: '0312345678',
          approval_status: 'PENDING_APPROVAL',
        });
      });

      test('missing company, representative or tax code -> 400, no user row left behind', async () => {
        for (const field of ['companyName', 'representativeName', 'taxCode', 'fullName']) {
          const body: Record<string, unknown> = distributorBody();
          delete body[field];
          const res = await call('POST', '/api/v1/auth/register/distributor', { body });
          assert.equal(res.status, 400, field);
          assert.deepEqual(res.body.error.fields, [field]);
        }
        const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM users');
        assert.equal(rows[0].n, 0);
      });

      test('tax code must match ^[0-9-]+$ -> 400', async () => {
        for (const taxCode of ['ABC123', '03 123', '']) {
          assert.equal((await registerDistributor({ taxCode })).status, 400, taxCode);
        }
      });

      test('duplicate tax code -> 409 and the second user is rolled back', async () => {
        assert.equal((await registerDistributor()).status, 201);
        const again = await registerDistributor({ email: 'other@example.com' });
        assert.equal(again.status, 409);
        assert.equal(again.body.error.code, 'TAX_CODE_ALREADY_REGISTERED');
        const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM users');
        assert.equal(rows[0].n, 1);
      });

      test('duplicate e-mail on the distributor route -> 409 EMAIL_ALREADY_REGISTERED', async () => {
        assert.equal((await registerCustomer('dist@example.com')).status, 201);
        const res = await registerDistributor();
        assert.equal(res.status, 409);
        assert.equal(res.body.error.code, 'EMAIL_ALREADY_REGISTERED');
      });

      test('user and profile are atomic: a failing profile insert rolls the user back', async () => {
        class FailingProfileRepo extends PgAccountsRepository {
          override async insertDistributorProfile(): Promise<void> {
            throw new Error('profile insert failed');
          }
        }
        const service = new AccountsService(db.pool, config, hook, new FailingProfileRepo());
        await assert.rejects(
          service.registerDistributor(distributorBody({ email: 'atomic@example.com' })),
          /profile insert failed/,
        );
        const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM users');
        assert.equal(rows[0].n, 0);
      });
    });

    // ------------------------------------------------------------------------ Admin
    describe('Admin', () => {
      test('seeded admin only reaches admin endpoints (even if seeded with mixed-case e-mail)', async () => {
        await seedAdmin('Admin@Example.com');
        const { res, cookie } = await login('admin@example.com');
        assert.equal(res.status, 200);
        assert.equal(res.body.user.role, 'ADMIN');
        await expectProbes(cookie, 'admin');
      });

      test('there is no self-service route that creates an admin', async () => {
        const res = await call('POST', '/api/v1/auth/register/admin', {
          body: { email: 'x@example.com', password: PASSWORD },
        });
        assert.equal(res.status, 404);
      });
    });

    // ------------------------------------------------------------------------ Session / security
    describe('Session expiry, logout and server-side checks', () => {
      test('no cookie -> 401 SESSION_INVALID', async () => {
        const res = await call('GET', '/__probe/customer');
        assert.equal(res.status, 401);
        assert.equal(res.body.error.code, 'SESSION_INVALID');
      });

      test('cookie lifetime, JWT exp and database deadline all agree', async () => {
        await registerCustomer();
        const { setCookie, cookie } = await login('cus@example.com');
        assert.match(setCookie, /HttpOnly/i);
        assert.match(setCookie, /SameSite=Lax/i);
        const expectedTtl = config.sessionTtlSeconds;
        const ttlRegex = new RegExp(`Max-Age=(${expectedTtl}|${expectedTtl - 1})`, 'i');
        assert.match(setCookie, ttlRegex);
        const token = decodeURIComponent(cookie.split('=')[1]);
        const exp = (jwt.decode(token) as { exp: number }).exp;
        const { rows } = await db.pool.query(
          'SELECT floor(extract(epoch FROM expires_at))::bigint AS e FROM sessions',
        );
        assert.equal(String(exp), String(rows[0].e));
      });

      test('an expired session -> 401 even though the JWT itself is still valid', async () => {
        await registerCustomer();
        const { cookie } = await login('cus@example.com');
        assert.equal((await call('GET', '/__probe/customer', { cookie })).status, 200);
        await db.pool.query(
          `UPDATE sessions SET issued_at = clock_timestamp() - interval '2 minutes',
          expires_at = clock_timestamp() - interval '1 minute'`,
        );
        const res = await call('GET', '/__probe/customer', { cookie });
        assert.equal(res.status, 401);
        assert.equal(res.body.error.code, 'SESSION_INVALID');
      });

      test('logout needs a CSRF token, releases holds, revokes the session', async () => {
        await registerCustomer();
        const { cookie, csrf } = await login('cus@example.com');
        const noCsrf = await call('POST', '/api/v1/auth/logout', { cookie });
        assert.equal(noCsrf.status, 403);
        assert.equal(noCsrf.body.error.code, 'CSRF_INVALID');
        assert.equal(
          (await call('POST', '/api/v1/auth/logout', { cookie, csrf: 'nope' })).status,
          403,
        );
        assert.equal(hook.calls.length, 0);

        const out = await call('POST', '/api/v1/auth/logout', { cookie, csrf });
        assert.equal(out.status, 204);
        assert.equal(hook.calls.length, 1);
        const { rows } = await db.pool.query('SELECT jti, revoked_at FROM sessions');
        assert.equal(hook.calls[0], rows[0].jti);
        assert.notEqual(rows[0].revoked_at, null);

        const reuse = await call('GET', '/__probe/customer', { cookie });
        assert.equal(reuse.status, 401);
      });

      test('if releasing holds fails, logout rolls back and the session stays valid', async () => {
        await registerCustomer();
        const { cookie, csrf } = await login('cus@example.com');
        hook.fail = true;
        const originalError = console.error;
        console.error = () => undefined; // Express logs the unexpected error
        try {
          const out = await call('POST', '/api/v1/auth/logout', { cookie, csrf });
          assert.equal(out.status, 500);
        } finally {
          console.error = originalError;
        }
        const { rows } = await db.pool.query('SELECT revoked_at FROM sessions');
        assert.equal(rows[0].revoked_at, null);
        assert.equal((await call('GET', '/__probe/customer', { cookie })).status, 200);
      });

      test('role and status are re-read from the database on every request', async () => {
        await registerCustomer();
        const { cookie } = await login('cus@example.com');
        assert.equal((await call('GET', '/__probe/admin', { cookie })).status, 403);
        await db.pool.query(`UPDATE users SET role='ADMIN'`);
        assert.equal((await call('GET', '/__probe/admin', { cookie })).status, 200);
        await db.pool.query(`UPDATE users SET status='SUSPENDED'`);
        assert.equal((await call('GET', '/__probe/admin', { cookie })).status, 401);
      });

      test('suspended accounts cannot log in and get no session', async () => {
        await registerCustomer();
        await db.pool.query(`UPDATE users SET status='SUSPENDED'`);
        const { res } = await login('cus@example.com');
        assert.equal(res.status, 403);
        assert.equal(res.body.error.code, 'ACCOUNT_NOT_ACTIVE');
        const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM sessions');
        assert.equal(rows[0].n, 0);
      });

      test('wrong password and unknown e-mail are indistinguishable', async () => {
        await registerCustomer();
        const wrong = await login('cus@example.com', 'WrongPassword1');
        const unknown = await login('ghost@example.com');
        assert.equal(wrong.res.status, 401);
        assert.equal(unknown.res.status, 401);
        assert.deepEqual(wrong.res.body, unknown.res.body);
        assert.equal(wrong.setCookie, undefined);
      });

      test('forged, unsigned and unknown-session tokens are rejected', async () => {
        await registerCustomer();
        const { cookie } = await login('cus@example.com');
        const sub = '1';
        const base = { issuer: config.jwtIssuer, audience: config.jwtAudience, subject: sub };
        const forged = jwt.sign({}, 'x'.repeat(40), { ...base, jwtid: 'forged', expiresIn: 600 });
        const unsigned = jwt.sign({}, '', { ...base, jwtid: 'none', algorithm: 'none' });
        const ghost = jwt.sign({}, config.jwtSecret, {
          ...base,
          jwtid: 'no-such-session',
          expiresIn: 600,
        });
        const wrongAudience = jwt.sign({}, config.jwtSecret, {
          ...base,
          audience: 'other',
          jwtid: cookie,
          expiresIn: 600,
        });
        for (const token of [forged, unsigned, ghost, wrongAudience]) {
          const res = await call('GET', '/__probe/customer', {
            cookie: `cinehub_session=${token}`,
          });
          assert.equal(res.status, 401);
        }
      });

      test('state-changing requests need an allowed Origin', async () => {
        const evil = await call('POST', '/api/v1/auth/login', {
          origin: 'http://evil.example',
          body: { email: 'a@example.com', password: PASSWORD },
        });
        assert.equal(evil.status, 403);
        assert.equal(evil.body.error.code, 'ORIGIN_NOT_ALLOWED');
        const none = await call('POST', '/api/v1/auth/login', {
          origin: null,
          body: { email: 'a@example.com', password: PASSWORD },
        });
        assert.equal(none.status, 403);
      });
    });
  },
);
