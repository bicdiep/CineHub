import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import { createAccountsModule } from './accounts.module.js';
import type { AccountsModule } from './accounts.module.js';
import type { AccountsConfig, SessionRevocationHook } from './accounts.types.js';
import { AVATAR_MAX_BYTES } from './avatar.image.js';
import { createTestDb, TEST_DATABASE_URL } from './test-fixtures/accounts-test-db.js';
import type { TestDb } from './test-fixtures/accounts-test-db.js';
import { JPEG_BYTES, PNG_BYTES, WEBP_BYTES } from './test-fixtures/image-bytes.js';

const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'CorrectHorse1!'; // also satisfies the UC01 A2 strength rule
const NEW_PASSWORD = 'BrandNewHorse2!';
const config: AccountsConfig = {
  jwtSecret: 'j'.repeat(40),
  jwtIssuer: 'cinehub-test',
  jwtAudience: 'cinehub-web',
  csrfSecret: 'c'.repeat(40),
  sessionTtlSeconds: 3600,
  bcryptCost: 4,
};

// db/migrations/002 (genres, user_genre_preferences); the shared accounts fixture only has 001.
const GENRE_SCHEMA = `
  CREATE TABLE genres (
    id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );
  CREATE TABLE user_genre_preferences (
    user_id  BIGINT REFERENCES users(id) ON DELETE CASCADE,
    genre_id BIGINT REFERENCES genres(id),
    PRIMARY KEY (user_id, genre_id)
  );`;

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
  raw?: Buffer;
  contentType?: string;
  cookie?: string;
  csrf?: string;
  origin?: string | null;
}

describe(
  'Profile (UC03): view, edit, avatar, preferred genres, change password',
  {
    skip: !TEST_DATABASE_URL,
  },
  () => {
    let db: TestDb;
    let mod: AccountsModule;
    let server: Server;
    let base: string;
    const hook = new RecordingHook();

    before(async () => {
      db = await createTestDb();
      await db.pool.query(GENRE_SCHEMA);
      mod = createAccountsModule({
        pool: db.pool,
        config,
        allowedOrigins: [ORIGIN],
        secureCookies: false,
        revocation: hook,
      });
      const app = express();
      app.use('/api/v1/auth', mod.router);
      app.use('/api/v1/profile', mod.profileRouter);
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
      await db.pool.query('TRUNCATE users, genres RESTART IDENTITY CASCADE');
      hook.calls = [];
      hook.fail = false;
    });

    async function call(method: string, urlPath: string, o: CallOptions = {}) {
      const headers: Record<string, string> = {};
      if (o.body !== undefined) headers['content-type'] = 'application/json';
      if (o.raw) headers['content-type'] = o.contentType ?? 'image/png';
      if (o.cookie) headers.cookie = o.cookie;
      if (o.csrf) headers['x-csrf-token'] = o.csrf;
      const origin = o.origin === undefined ? ORIGIN : o.origin;
      if (origin) headers.origin = origin;
      let body: BodyInit | undefined;
      if (o.raw) body = new Uint8Array(o.raw);
      else if (o.body !== undefined) body = JSON.stringify(o.body);
      const res = await fetch(base + urlPath, { method, headers, body });
      const bytes = Buffer.from(await res.arrayBuffer());
      const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
      return {
        status: res.status,
        body: isJson ? JSON.parse(bytes.toString('utf8')) : undefined,
        bytes,
        headers: res.headers,
      };
    }

    // ---- fixtures: users are inserted directly, then log in through the real API ----
    async function addUser(
      role: 'CUSTOMER' | 'DISTRIBUTOR' | 'ADMIN',
      email: string,
      over: { fullName?: string; phone?: string | null; approval?: string } = {},
    ): Promise<string> {
      const { rows } = await db.pool.query<{ id: string }>(
        `INSERT INTO users(email,full_name,phone,password_hash,role)
       VALUES($1,$2,$3,$4,$5) RETURNING id::text AS id`,
        [
          email,
          over.fullName ?? 'Test User',
          over.phone === undefined ? '0912345678' : over.phone,
          await bcrypt.hash(PASSWORD, 4),
          role,
        ],
      );
      if (role === 'DISTRIBUTOR') {
        const approval = over.approval ?? 'ACTIVE';
        await db.pool.query(
          `INSERT INTO distributor_profiles(user_id,company_name,representative_name,tax_code,
                                          approval_status,rejection_reason)
         VALUES($1,'Acme Films','Nguyen Van A','0312345678',$2,$3)`,
          [rows[0].id, approval, approval === 'REJECTED' ? 'Tax code could not be verified' : null],
        );
      }
      return rows[0].id;
    }

    async function login(email: string, password = PASSWORD) {
      const res = await call('POST', '/api/v1/auth/login', { body: { email, password } });
      return {
        res,
        cookie: res.headers.getSetCookie()[0]?.split(';')[0] ?? '',
        csrf: res.body?.csrfToken as string,
      };
    }

    async function addGenres(...names: string[]): Promise<string[]> {
      const ids: string[] = [];
      for (const name of names) {
        const { rows } = await db.pool.query<{ id: string }>(
          'INSERT INTO genres(name) VALUES($1) RETURNING id::text AS id',
          [name],
        );
        ids.push(rows[0].id);
      }
      return ids;
    }

    const userRow = async (id: string) =>
      (await db.pool.query('SELECT * FROM users WHERE id=$1', [id])).rows[0];
    const preferred = async (id: string) =>
      (
        await db.pool.query<{ genre_id: string }>(
          'SELECT genre_id::text FROM user_genre_preferences WHERE user_id=$1 ORDER BY genre_id',
          [id],
        )
      ).rows.map((r) => r.genre_id);
    /** How many users have an avatar stored in the database. */
    const storedAvatars = async () =>
      (
        await db.pool.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM users WHERE avatar_data IS NOT NULL',
        )
      ).rows[0].n;

    // ------------------------------------------------------------------ access control
    describe('access control', () => {
      test('every route needs a session (401)', async () => {
        for (const [method, p] of [
          ['GET', '/api/v1/profile'],
          ['PATCH', '/api/v1/profile'],
          ['GET', '/api/v1/profile/avatar'],
          ['PUT', '/api/v1/profile/avatar'],
          ['DELETE', '/api/v1/profile/avatar'],
          ['POST', '/api/v1/profile/password'],
        ] as const) {
          const res = await call(method, p, method === 'GET' ? {} : { body: {} });
          assert.equal(res.status, 401, `${method} ${p}`);
          assert.equal(res.body.error.code, 'SESSION_INVALID');
        }
      });

      test('state-changing routes need the CSRF token and an allowed Origin (403)', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        const noCsrf = await call('PATCH', '/api/v1/profile', { cookie, body: { fullName: 'X' } });
        assert.equal(noCsrf.status, 403);
        assert.equal(noCsrf.body.error.code, 'CSRF_INVALID');
        const badOrigin = await call('PATCH', '/api/v1/profile', {
          cookie,
          csrf,
          origin: 'https://evil.example',
          body: { fullName: 'X' },
        });
        assert.equal(badOrigin.status, 403);
        assert.equal(badOrigin.body.error.code, 'ORIGIN_NOT_ALLOWED');
        const upload = await call('PUT', '/api/v1/profile/avatar', { cookie, raw: PNG_BYTES });
        assert.equal(upload.status, 403);
      });

      test('a suspended account loses access on its next request', async () => {
        const id = await addUser('CUSTOMER', 'cus@example.com');
        const { cookie } = await login('cus@example.com');
        await db.pool.query("UPDATE users SET status='SUSPENDED' WHERE id=$1", [id]);
        assert.equal((await call('GET', '/api/v1/profile', { cookie })).status, 401);
      });
    });

    // ------------------------------------------------------------------ Customer
    describe('Customer', () => {
      test('views the profile with genre options and never sees secrets', async () => {
        const id = await addUser('CUSTOMER', 'cus@example.com', { fullName: 'Tran Thi B' });
        const [action, drama] = await addGenres('Action', 'Drama');
        await db.pool.query('INSERT INTO user_genre_preferences VALUES($1,$2)', [id, drama]);
        const { cookie } = await login('cus@example.com');

        const res = await call('GET', '/api/v1/profile', { cookie });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const p = res.body.profile;
        assert.equal(p.role, 'CUSTOMER');
        assert.equal(p.email, 'cus@example.com');
        assert.equal(p.fullName, 'Tran Thi B');
        assert.equal(p.phone, '0912345678');
        assert.equal(p.avatarVersion, null);
        assert.equal(p.distributor, null);
        assert.deepEqual(p.preferredGenreIds, [drama]);
        assert.deepEqual(p.genreOptions, [
          { id: action, name: 'Action' },
          { id: drama, name: 'Drama' },
        ]);
        const text = JSON.stringify(res.body);
        for (const secret of ['password', 'avatar_path', 'avatarPath'])
          assert.equal(text.includes(secret), false, secret);
      });

      test('edits name, phone and preferred genres in one request (UC03 main flow)', async () => {
        const id = await addUser('CUSTOMER', 'cus@example.com');
        const [a, b, c] = await addGenres('Action', 'Comedy', 'Drama');
        await db.pool.query('INSERT INTO user_genre_preferences VALUES($1,$2)', [id, a]);
        const { cookie, csrf } = await login('cus@example.com');

        const res = await call('PATCH', '/api/v1/profile', {
          cookie,
          csrf,
          body: { fullName: '  Le Van C  ', phone: '0987654321', preferredGenreIds: [b, c, c] },
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.profile.fullName, 'Le Van C'); // trimmed
        assert.equal(res.body.profile.phone, '0987654321');
        assert.deepEqual(res.body.profile.preferredGenreIds.sort(), [b, c].sort());
        assert.deepEqual(await preferred(id), [b, c].sort());
        assert.equal((await userRow(id)).full_name, 'Le Van C');
      });

      test('a partial request changes only what it carries; [] clears the genres', async () => {
        const id = await addUser('CUSTOMER', 'cus@example.com', { fullName: 'Keep Me' });
        const [a] = await addGenres('Action');
        await db.pool.query('INSERT INTO user_genre_preferences VALUES($1,$2)', [id, a]);
        const { cookie, csrf } = await login('cus@example.com');

        await call('PATCH', '/api/v1/profile', { cookie, csrf, body: { phone: '0900000001' } });
        let row = await userRow(id);
        assert.equal(row.full_name, 'Keep Me');
        assert.equal(row.phone, '0900000001');
        assert.deepEqual(await preferred(id), [a]);

        const cleared = await call('PATCH', '/api/v1/profile', {
          cookie,
          csrf,
          body: { preferredGenreIds: [] },
        });
        assert.equal(cleared.status, 200);
        assert.deepEqual(await preferred(id), []);
        row = await userRow(id);
        assert.equal(row.phone, '0900000001');
      });

      test('validation errors name the fields and change nothing (UC03 validation)', async () => {
        const id = await addUser('CUSTOMER', 'cus@example.com', { fullName: 'Original' });
        const { cookie, csrf } = await login('cus@example.com');
        for (const [body, field] of [
          [{ phone: '12345' }, 'phone'],
          [{ phone: '+84912345678' }, 'phone'],
          [{ fullName: '   ' }, 'fullName'],
          [{ fullName: 'x'.repeat(256) }, 'fullName'],
          [{ preferredGenreIds: ['abc'] }, 'preferredGenreIds.0'],
        ] as const) {
          const res = await call('PATCH', '/api/v1/profile', { cookie, csrf, body });
          assert.equal(res.status, 400, JSON.stringify(body));
          assert.equal(res.body.error.code, 'VALIDATION_FAILED');
          assert.ok(res.body.error.fields.includes(field), `${JSON.stringify(body)} -> ${field}`);
        }
        const empty = await call('PATCH', '/api/v1/profile', { cookie, csrf, body: {} });
        assert.equal(empty.status, 400);
        assert.equal((await userRow(id)).full_name, 'Original');
      });

      test('an unknown genre id rejects the whole save: nothing is half-applied', async () => {
        const id = await addUser('CUSTOMER', 'cus@example.com', { fullName: 'Original' });
        const [a, b] = await addGenres('Action', 'Drama');
        await db.pool.query('INSERT INTO user_genre_preferences VALUES($1,$2)', [id, a]);
        const { cookie, csrf } = await login('cus@example.com');

        const res = await call('PATCH', '/api/v1/profile', {
          cookie,
          csrf,
          body: { fullName: 'Changed', preferredGenreIds: [b, '999999'] },
        });
        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, 'INVALID_GENRE');
        assert.equal((await userRow(id)).full_name, 'Original'); // name rolled back too
        assert.deepEqual(await preferred(id), [a]); // old preferences kept
      });

      test('cannot choose role, status, e-mail or any file path (mass assignment)', async () => {
        const id = await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        for (const extra of [
          { role: 'ADMIN' },
          { status: 'ACTIVE' },
          { email: 'other@example.com' },
          { avatarPath: '../../etc/passwd' },
          { passwordHash: 'x' },
          { companyName: 'Acme' },
          { representativeName: 'Someone' },
          { taxCode: '123' },
        ]) {
          const res = await call('PATCH', '/api/v1/profile', {
            cookie,
            csrf,
            body: { fullName: 'Hacker', ...extra },
          });
          assert.equal(res.status, 400, JSON.stringify(extra));
        }
        const row = await userRow(id);
        assert.equal(row.role, 'CUSTOMER');
        assert.equal(row.email, 'cus@example.com');
        assert.equal(row.full_name, 'Test User');
        assert.equal(row.avatar_path, null);
      });

      test('malformed JSON -> 400, not a crash', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        const res = await fetch(`${base}/api/v1/profile`, {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie,
            'x-csrf-token': csrf,
            origin: ORIGIN,
          },
          body: '{"fullName":',
        });
        assert.equal(res.status, 400);
      });
    });

    // ------------------------------------------------------------------ Distributor
    describe('Distributor', () => {
      test('views the profile; edits Rep Name and Company Phone only (UC03 step 2)', async () => {
        const id = await addUser('DISTRIBUTOR', 'dist@example.com');
        const { cookie, csrf } = await login('dist@example.com');

        const view = await call('GET', '/api/v1/profile', { cookie });
        assert.deepEqual(view.body.profile.distributor, {
          companyName: 'Acme Films',
          representativeName: 'Nguyen Van A',
          taxCode: '0312345678',
          approvalStatus: 'ACTIVE',
          rejectionReason: null,
        });
        assert.deepEqual(view.body.profile.genreOptions, []);

        const res = await call('PATCH', '/api/v1/profile', {
          cookie,
          csrf,
          body: { representativeName: 'Pham Van D', phone: '0933333333' },
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.profile.distributor.representativeName, 'Pham Van D');
        assert.equal(res.body.profile.phone, '0933333333');
        assert.equal(res.body.profile.distributor.companyName, 'Acme Films');
        assert.equal(res.body.profile.distributor.taxCode, '0312345678');
        assert.equal((await userRow(id)).full_name, 'Test User');

        // Email, Tax Code, company name and the other roles' fields are not editable.
        for (const forbidden of [
          { taxCode: '999' },
          { companyName: 'Hacked Ltd' },
          { fullName: 'Someone Else' },
          { email: 'new@example.com' },
          { approvalStatus: 'ACTIVE' },
          { preferredGenreIds: [] },
        ]) {
          const bad = await call('PATCH', '/api/v1/profile', { cookie, csrf, body: forbidden });
          assert.equal(bad.status, 400, JSON.stringify(forbidden));
        }
      });

      test('PENDING_APPROVAL and REJECTED distributors can still edit the profile', async () => {
        for (const approval of ['PENDING_APPROVAL', 'REJECTED']) {
          await db.pool.query('TRUNCATE users RESTART IDENTITY CASCADE');
          const id = await addUser('DISTRIBUTOR', 'dist@example.com', { approval });
          const { res: loginRes, cookie, csrf } = await login('dist@example.com');
          assert.equal(loginRes.body.distributorStatus, approval);

          const view = await call('GET', '/api/v1/profile', { cookie });
          assert.equal(view.status, 200, approval);
          assert.equal(view.body.profile.distributor.approvalStatus, approval);
          assert.equal(
            view.body.profile.distributor.rejectionReason,
            approval === 'REJECTED' ? 'Tax code could not be verified' : null,
          );

          const res = await call('PATCH', '/api/v1/profile', {
            cookie,
            csrf,
            body: { representativeName: `Edited ${approval}`, phone: '0944444444' },
          });
          assert.equal(res.status, 200, approval);
          assert.equal(res.body.profile.distributor.representativeName, `Edited ${approval}`);
          // Editing never changes the approval decision.
          const { rows } = await db.pool.query(
            'SELECT approval_status FROM distributor_profiles WHERE user_id=$1',
            [id],
          );
          assert.equal(rows[0].approval_status, approval);
        }
      });

      test('invalid rep name or phone changes nothing', async () => {
        const id = await addUser('DISTRIBUTOR', 'dist@example.com');
        const { cookie, csrf } = await login('dist@example.com');
        for (const body of [{ representativeName: '   ' }, { phone: '12345' }]) {
          const res = await call('PATCH', '/api/v1/profile', { cookie, csrf, body });
          assert.equal(res.status, 400, JSON.stringify(body));
          assert.equal(res.body.error.code, 'VALIDATION_FAILED');
        }
        const { rows } = await db.pool.query(
          'SELECT representative_name FROM distributor_profiles WHERE user_id=$1',
          [id],
        );
        assert.equal(rows[0].representative_name, 'Nguyen Van A');
        assert.equal((await userRow(id)).phone, '0912345678');
      });
    });

    // ------------------------------------------------------------------ Administrator
    describe('Administrator', () => {
      test('views the profile and edits the Display Name only (UC03 step 2)', async () => {
        const id = await addUser('ADMIN', 'admin@example.com', { phone: null });
        const { cookie, csrf } = await login('admin@example.com');

        const view = await call('GET', '/api/v1/profile', { cookie });
        assert.equal(view.body.profile.role, 'ADMIN');
        assert.equal(view.body.profile.email, 'admin@example.com');
        assert.equal(view.body.profile.distributor, null);
        assert.deepEqual(view.body.profile.genreOptions, []);

        const res = await call('PATCH', '/api/v1/profile', {
          cookie,
          csrf,
          body: { fullName: 'Quan Tri Vien' },
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.profile.fullName, 'Quan Tri Vien');
        assert.equal((await userRow(id)).full_name, 'Quan Tri Vien');

        for (const forbidden of [
          { phone: '0911111111' },
          { role: 'CUSTOMER' },
          { email: 'x@example.com' },
          { companyName: 'Acme' },
        ]) {
          const bad = await call('PATCH', '/api/v1/profile', { cookie, csrf, body: forbidden });
          assert.equal(bad.status, 400, JSON.stringify(forbidden));
        }
        assert.equal((await userRow(id)).role, 'ADMIN');
      });
    });

    // ------------------------------------------------------------------ avatar
    describe('Avatar', () => {
      test('uploads a PNG, serves it back, and shows up in the profile', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');

        const up = await call('PUT', '/api/v1/profile/avatar', { cookie, csrf, raw: PNG_BYTES });
        assert.equal(up.status, 200);
        assert.match(up.body.avatarVersion, /^[0-9a-f-]{36}$/);
        assert.equal(await storedAvatars(), 1);

        const img = await call('GET', '/api/v1/profile/avatar', { cookie });
        assert.equal(img.status, 200);
        assert.equal(img.headers.get('content-type'), 'image/png');
        assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
        assert.match(img.headers.get('cache-control') ?? '', /^public/);
        assert.deepEqual(img.bytes, PNG_BYTES);

        const profile = await call('GET', '/api/v1/profile', { cookie });
        assert.equal(profile.body.profile.avatarVersion, up.body.avatarVersion);
        assert.equal(JSON.stringify(profile.body).includes('avatar_data'), false); // no raw column leaks
      });

      test('accepts WEBP as well (UC03 step 4: jpg/jpeg/png/webp)', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        const up = await call('PUT', '/api/v1/profile/avatar', {
          cookie,
          csrf,
          raw: WEBP_BYTES,
          contentType: 'image/webp',
        });
        assert.equal(up.status, 200);
        const img = await call('GET', '/api/v1/profile/avatar', { cookie });
        assert.equal(img.headers.get('content-type'), 'image/webp');
        assert.deepEqual(img.bytes, WEBP_BYTES);
      });

      test('replacing the avatar overwrites the old image (JPEG after PNG)', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        const first = await call('PUT', '/api/v1/profile/avatar', { cookie, csrf, raw: PNG_BYTES });
        const second = await call('PUT', '/api/v1/profile/avatar', {
          cookie,
          csrf,
          raw: JPEG_BYTES,
          contentType: 'image/jpeg',
        });
        assert.equal(second.status, 200);
        assert.notEqual(first.body.avatarVersion, second.body.avatarVersion);
        assert.equal(await storedAvatars(), 1);
        const img = await call('GET', '/api/v1/profile/avatar', { cookie });
        assert.equal(img.headers.get('content-type'), 'image/jpeg');
        assert.deepEqual(img.bytes, JPEG_BYTES);
      });

      test('rejects what is not a JPG/PNG even if the header says so (UC03 validation)', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');

        const fake = await call('PUT', '/api/v1/profile/avatar', {
          cookie,
          csrf,
          raw: Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
          ),
          contentType: 'image/png',
        });
        assert.equal(fake.status, 400);
        assert.equal(fake.body.error.code, 'INVALID_IMAGE');

        const empty = await call('PUT', '/api/v1/profile/avatar', {
          cookie,
          csrf,
          raw: Buffer.alloc(0),
        });
        assert.equal(empty.status, 400);

        for (const contentType of ['image/gif', 'image/svg+xml', 'image/bmp', 'text/plain']) {
          const res = await call('PUT', '/api/v1/profile/avatar', {
            cookie,
            csrf,
            raw: PNG_BYTES,
            contentType,
          });
          assert.equal(res.status, 415, contentType);
          assert.equal(res.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
        }
        assert.equal(await storedAvatars(), 0);
      });

      test('rejects a file over 5 MB with 413 and stores nothing', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        const tooBig = Buffer.concat([PNG_BYTES, Buffer.alloc(AVATAR_MAX_BYTES)]);
        const res = await call('PUT', '/api/v1/profile/avatar', { cookie, csrf, raw: tooBig });
        assert.equal(res.status, 413);
        assert.equal(res.body.error.code, 'PAYLOAD_TOO_LARGE');
        assert.equal(await storedAvatars(), 0);
      });

      test('removing the avatar clears it; GET then answers 404', async () => {
        const id = await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        await call('PUT', '/api/v1/profile/avatar', { cookie, csrf, raw: PNG_BYTES });

        const del = await call('DELETE', '/api/v1/profile/avatar', { cookie, csrf });
        assert.equal(del.status, 204);
        assert.equal(await storedAvatars(), 0);
        assert.equal((await userRow(id)).avatar_version, null);
        const img = await call('GET', '/api/v1/profile/avatar', { cookie });
        assert.equal(img.status, 404);
        assert.equal(img.body.error.code, 'AVATAR_NOT_FOUND');
        // Idempotent.
        assert.equal(
          (await call('DELETE', '/api/v1/profile/avatar', { cookie, csrf })).status,
          204,
        );
      });

      test('every role can have an avatar, and anyone can see it without logging in', async () => {
        const ids = [
          await addUser('CUSTOMER', 'cus@example.com'),
          await addUser('DISTRIBUTOR', 'dist@example.com', { approval: 'PENDING_APPROVAL' }),
          await addUser('ADMIN', 'admin@example.com'),
        ];
        const images = [
          { raw: PNG_BYTES, contentType: 'image/png' },
          { raw: JPEG_BYTES, contentType: 'image/jpeg' },
          { raw: WEBP_BYTES, contentType: 'image/webp' },
        ];
        const sessions: Awaited<ReturnType<typeof login>>[] = [];
        for (const [i, email] of [
          'cus@example.com',
          'dist@example.com',
          'admin@example.com',
        ].entries()) {
          const s = await login(email);
          assert.equal(
            (await call('PUT', '/api/v1/profile/avatar', { ...s, ...images[i] })).status,
            200,
            email,
          );
          sessions.push(s);
        }
        assert.equal(await storedAvatars(), 3);

        // No cookie at all: the avatar of each user is public, and each URL gives that user's image.
        for (const [i, id] of ids.entries()) {
          const img = await call('GET', `/api/v1/profile/avatar/${id}`);
          assert.equal(img.status, 200, id);
          assert.equal(img.headers.get('content-type'), images[i].contentType);
          assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
          assert.match(img.headers.get('cache-control') ?? '', /^public/);
          assert.deepEqual(img.bytes, images[i].raw);
        }

        // Another logged-in user sees it too, and a user without an avatar is a plain 404.
        assert.equal(
          (await call('GET', `/api/v1/profile/avatar/${ids[0]}`, sessions[1])).status,
          200,
        );
        await call('DELETE', '/api/v1/profile/avatar', sessions[0]);
        assert.equal((await call('GET', `/api/v1/profile/avatar/${ids[0]}`)).status, 404);
        assert.equal((await call('GET', '/api/v1/profile/avatar', sessions[0])).status, 404);
        assert.equal((await call('GET', `/api/v1/profile/avatar/${ids[1]}`)).status, 200);
      });

      test('the public route answers 404 for unknown and malformed ids', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        for (const id of ['999999', '0', '-1', '1abc', '1.5', '99999999999999999999999']) {
          const res = await call('GET', `/api/v1/profile/avatar/${id}`);
          assert.equal(res.status, 404, id);
          assert.equal(res.body.error.code, 'AVATAR_NOT_FOUND');
        }
      });
    });

    // ------------------------------------------------------------------ change password
    describe('Change password', () => {
      const body = (over: Record<string, unknown> = {}) => ({
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
        ...over,
      });

      test('changes the password: the new one logs in, the old one no longer does', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');

        const res = await call('POST', '/api/v1/profile/password', { cookie, csrf, body: body() });
        assert.equal(res.status, 204);
        assert.equal(JSON.stringify(res.body ?? {}).includes(NEW_PASSWORD), false);

        assert.equal((await login('cus@example.com', NEW_PASSWORD)).res.status, 200);
        assert.equal((await login('cus@example.com', PASSWORD)).res.status, 401);
        // The session that changed the password stays signed in.
        assert.equal((await call('GET', '/api/v1/profile', { cookie })).status, 200);
      });

      test('works for all three roles', async () => {
        for (const [role, email] of [
          ['CUSTOMER', 'cus@example.com'],
          ['DISTRIBUTOR', 'dist@example.com'],
          ['ADMIN', 'admin@example.com'],
        ] as const) {
          await addUser(role, email, { approval: 'PENDING_APPROVAL' });
          const { cookie, csrf } = await login(email);
          const res = await call('POST', '/api/v1/profile/password', {
            cookie,
            csrf,
            body: body(),
          });
          assert.equal(res.status, 204, role);
          assert.equal((await login(email, NEW_PASSWORD)).res.status, 200, role);
        }
      });

      test('signs every other session out and releases their seat holds', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const here = await login('cus@example.com');
        const phone = await login('cus@example.com');
        const { rows } = await db.pool.query<{ jti: string }>(
          'SELECT jti FROM sessions ORDER BY issued_at',
        );
        const [hereJti, phoneJti] = rows.map((r) => r.jti);

        const res = await call('POST', '/api/v1/profile/password', {
          cookie: here.cookie,
          csrf: here.csrf,
          body: body(),
        });
        assert.equal(res.status, 204);
        assert.deepEqual(hook.calls, [phoneJti]); // never the current session
        assert.equal((await call('GET', '/api/v1/profile', { cookie: phone.cookie })).status, 401);
        assert.equal((await call('GET', '/api/v1/profile', { cookie: here.cookie })).status, 200);
        const { rows: alive } = await db.pool.query(
          'SELECT jti FROM sessions WHERE revoked_at IS NULL',
        );
        assert.deepEqual(
          alive.map((r) => r.jti),
          [hereJti],
        );
      });

      test('a failing seat-hold hook rolls everything back (password and sessions)', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const here = await login('cus@example.com');
        const phone = await login('cus@example.com');
        hook.fail = true;
        const res = await call('POST', '/api/v1/profile/password', {
          cookie: here.cookie,
          csrf: here.csrf,
          body: body(),
        });
        assert.equal(res.status, 500);
        hook.fail = false;
        assert.equal((await login('cus@example.com', PASSWORD)).res.status, 200);
        assert.equal((await login('cus@example.com', NEW_PASSWORD)).res.status, 401);
        assert.equal((await call('GET', '/api/v1/profile', { cookie: phone.cookie })).status, 200);
      });

      test('wrong current password -> 400 CURRENT_PASSWORD_INCORRECT, nothing changes', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        const res = await call('POST', '/api/v1/profile/password', {
          cookie,
          csrf,
          body: body({ currentPassword: 'WrongPassword9' }),
        });
        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, 'CURRENT_PASSWORD_INCORRECT');
        assert.equal((await login('cus@example.com', PASSWORD)).res.status, 200);
      });

      test('new password equal to the current one -> 400 PASSWORD_UNCHANGED', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        const res = await call('POST', '/api/v1/profile/password', {
          cookie,
          csrf,
          body: body({ newPassword: PASSWORD, confirmPassword: PASSWORD }),
        });
        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, 'PASSWORD_UNCHANGED');
      });

      test('validation: too short, over 72 bytes, mismatch, missing, extra keys -> 400', async () => {
        await addUser('CUSTOMER', 'cus@example.com');
        const { cookie, csrf } = await login('cus@example.com');
        const long = 'é'.repeat(37);
        for (const [over, field] of [
          [{ newPassword: 'Sh0rt!', confirmPassword: 'Sh0rt!' }, 'newPassword'],
          [{ newPassword: long, confirmPassword: long }, 'newPassword'],
          // UC01 A2 strength: uppercase, number and special character are all required.
          [{ newPassword: 'alllowercase1!', confirmPassword: 'alllowercase1!' }, 'newPassword'],
          [{ newPassword: 'NoNumberHere!', confirmPassword: 'NoNumberHere!' }, 'newPassword'],
          [{ newPassword: 'NoSpecial123', confirmPassword: 'NoSpecial123' }, 'newPassword'],
          [{ confirmPassword: 'Different1' }, 'confirmPassword'],
          [{ currentPassword: '' }, 'currentPassword'],
        ] as const) {
          const res = await call('POST', '/api/v1/profile/password', {
            cookie,
            csrf,
            body: body(over),
          });
          assert.equal(res.status, 400, JSON.stringify(over));
          assert.equal(res.body.error.code, 'VALIDATION_FAILED');
          assert.ok(res.body.error.fields.includes(field), field);
          // Field names only: submitted passwords are never echoed.
          assert.equal(JSON.stringify(res.body).includes('Different1'), false);
        }
        const extra = await call('POST', '/api/v1/profile/password', {
          cookie,
          csrf,
          body: body({ role: 'ADMIN' }),
        });
        assert.equal(extra.status, 400);
        assert.equal((await login('cus@example.com', PASSWORD)).res.status, 200);
      });
    });
  },
);
