import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, describe, test } from 'node:test';
import pg from 'pg';
import { PgCatalogRepository } from '../movie-catalog/catalog.repository.js';
import { CatalogService } from '../movie-catalog/catalog.service.js';
import { PgDistributorAdminRepository } from './distributor-admin.repository.js';
import { DistributorAdminService } from './distributor-admin.service.js';
import { DistributorAdminError } from './distributor-admin.types.js';

const url = process.env.TEST_DATABASE_URL;

const isAdminError = (status: number, code: string) => (err: unknown) =>
  err instanceof DistributorAdminError && err.status === status && err.code === code;

describe('UC15 & UC16 on real PostgreSQL', { skip: !url, concurrency: false }, () => {
  const schema = 'dist_admin_' + randomUUID().replaceAll('-', '');
  let adminPool: pg.Pool;
  let pool: pg.Pool;
  let service: DistributorAdminService;
  let catalogService: CatalogService;

  let adminAId: string;
  let adminBId: string;

  async function insertUser(
    role: 'ADMIN' | 'CUSTOMER' | 'DISTRIBUTOR',
    email: string,
    fullName: string,
    phone: string | null = '0912345678',
  ): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users(role, full_name, email, phone, password_hash, status)
       VALUES($1, $2, $3, $4, 'hash-not-used', 'ACTIVE')
       RETURNING id::text AS id`,
      [role, fullName, email, phone],
    );
    return rows[0]!.id;
  }

  async function insertDistributor(opts: {
    email: string;
    fullName: string;
    companyName: string;
    representativeName: string;
    taxCode: string;
    approvalStatus?: 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED';
    rejectionReason?: string | null;
    reviewedBy?: string | null;
  }): Promise<string> {
    const userId = await insertUser('DISTRIBUTOR', opts.email, opts.fullName);
    await pool.query(
      `INSERT INTO distributor_profiles(
         user_id, company_name, representative_name, tax_code,
         approval_status, rejection_reason, reviewed_by, reviewed_at
       ) VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        userId,
        opts.companyName,
        opts.representativeName,
        opts.taxCode,
        opts.approvalStatus ?? 'PENDING_APPROVAL',
        opts.rejectionReason ?? null,
        opts.reviewedBy ?? null,
        opts.reviewedBy ? new Date('2026-11-15T10:00:00Z') : null,
      ],
    );
    return userId;
  }

  async function insertMovie(opts: {
    distributorId: string;
    title: string;
    status: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';
    releaseDate?: string;
    durationMin?: number;
    trailerUrl?: string | null;
    posterPath?: string | null;
    rejectionReason?: string | null;
    reviewedBy?: string | null;
    genres?: string[];
  }): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO movies(
         distributor_id, title, synopsis, duration_min, release_date,
         poster_path, trailer_url, status, rejection_reason, reviewed_by, reviewed_at
       ) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id::text AS id`,
      [
        opts.distributorId,
        opts.title,
        `Tóm tắt phim ${opts.title}`,
        opts.durationMin ?? 120,
        opts.releaseDate ?? '2026-11-18',
        opts.posterPath ?? null,
        opts.trailerUrl ?? 'https://example.test/trailer',
        opts.status,
        opts.rejectionReason ?? null,
        opts.reviewedBy ?? null,
        opts.reviewedBy ? new Date('2026-11-16T10:00:00Z') : null,
      ],
    );
    const movieId = rows[0]!.id;
    for (const genreName of opts.genres ?? []) {
      const g = await pool.query<{ id: string }>(
        `INSERT INTO genres(name) VALUES($1)
         ON CONFLICT(name) DO UPDATE SET name = EXCLUDED.name
         RETURNING id::text AS id`,
        [genreName],
      );
      await pool.query('INSERT INTO movie_genres(movie_id, genre_id) VALUES($1, $2)', [
        movieId,
        g.rows[0]!.id,
      ]);
    }
    return movieId;
  }

  before(async () => {
    if (!url || !/test/i.test(new URL(url).pathname)) {
      throw new Error('Use an explicitly named test database');
    }
    adminPool = new pg.Pool({ connectionString: url, max: 1 });
    await adminPool.query('CREATE SCHEMA ' + schema);
    pool = new pg.Pool({ connectionString: url, options: '-c search_path=' + schema, max: 10 });
    const schemaSql = await readFile(
      new URL('./test-fixtures/distributor-admin-schema.sql', import.meta.url),
      'utf8',
    );
    await pool.query(schemaSql);
    service = new DistributorAdminService(pool, new PgDistributorAdminRepository());
    catalogService = new CatalogService(
      new PgCatalogRepository(pool),
      () => new Date('2026-11-20T05:00:00Z'),
    );
  });

  beforeEach(async () => {
    await pool.query(
      'TRUNCATE audit_log, notifications, movie_genres, movies, genres, distributor_profiles, users RESTART IDENTITY CASCADE',
    );
    adminAId = await insertUser('ADMIN', 'admin-a@example.com', 'Quản trị A');
    adminBId = await insertUser('ADMIN', 'admin-b@example.com', 'Quản trị B');
  });

  after(async () => {
    await pool?.end();
    await adminPool?.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await adminPool?.end();
  });

  // --------------------------------------------------------------------------- UC15
  describe('UC15 - Distributor approval', () => {
    test('lists distributors filtered by status with accurate counts across all statuses', async () => {
      const pending1 = await insertDistributor({
        email: 'p1@dist.test',
        fullName: 'Nguyễn Văn A',
        companyName: 'Alpha Studio',
        representativeName: 'Nguyễn Văn A',
        taxCode: '0101010101',
      });
      await insertDistributor({
        email: 'p2@dist.test',
        fullName: 'Trần Thị B',
        companyName: 'Beta Films',
        representativeName: 'Trần Thị B',
        taxCode: '0202020202',
      });
      await insertDistributor({
        email: 'a1@dist.test',
        fullName: 'Lê Văn C',
        companyName: 'Active Co',
        representativeName: 'Lê Văn C',
        taxCode: '0303030303',
        approvalStatus: 'ACTIVE',
        reviewedBy: adminAId,
      });
      await insertDistributor({
        email: 'r1@dist.test',
        fullName: 'Phạm Văn D',
        companyName: 'Rejected Co',
        representativeName: 'Phạm Văn D',
        taxCode: '0404040404',
        approvalStatus: 'REJECTED',
        rejectionReason: 'Thiếu giấy phép.',
        reviewedBy: adminAId,
      });

      const page1 = await service.listDistributors({
        status: 'PENDING_APPROVAL',
        page: 1,
        limit: 1,
      });
      assert.equal(page1.data.length, 1);
      assert.equal(page1.data[0]!.userId, pending1);
      assert.deepEqual(page1.meta, { page: 1, limit: 1, total: 2 });
      assert.deepEqual(page1.counts, { PENDING_APPROVAL: 2, ACTIVE: 1, REJECTED: 1 });

      const activeList = await service.listDistributors({ status: 'ACTIVE' });
      assert.equal(activeList.data.length, 1);
      assert.equal(activeList.data[0]!.reviewedByName, 'Quản trị A');
    });

    test('approve transitions PENDING_APPROVAL to ACTIVE and writes audit_log + notifications', async () => {
      const distId = await insertDistributor({
        email: 'approve@dist.test',
        fullName: 'Đại diện Phát hành',
        companyName: 'Cinema Partners',
        representativeName: 'Đại diện Phát hành',
        taxCode: '0505050505',
      });

      const approved = await service.reviewDistributor(adminAId, distId, { action: 'APPROVE' });
      assert.equal(approved.approvalStatus, 'ACTIVE');
      assert.equal(approved.rejectionReason, null);
      assert.equal(approved.reviewedBy, adminAId);
      assert.equal(approved.reviewedByName, 'Quản trị A');
      assert.ok(approved.reviewedAt);

      const audits = (
        await pool.query(
          `SELECT actor_id::text, entity_type, entity_id::text, action, old_value, new_value, reason
           FROM audit_log WHERE entity_type = 'DISTRIBUTOR_PROFILE' AND entity_id = $1`,
          [distId],
        )
      ).rows;
      assert.equal(audits.length, 1);
      assert.equal(audits[0].actor_id, adminAId);
      assert.equal(audits[0].action, 'DISTRIBUTOR_APPROVED');
      assert.deepEqual(audits[0].old_value, { approvalStatus: 'PENDING_APPROVAL' });
      assert.deepEqual(audits[0].new_value, { approvalStatus: 'ACTIVE', rejectionReason: null });
      assert.equal(audits[0].reason, null);

      const notifs = (
        await pool.query(
          `SELECT user_id::text, type, entity_type, entity_id::text, message
           FROM notifications WHERE user_id = $1`,
          [distId],
        )
      ).rows;
      assert.equal(notifs.length, 1);
      assert.equal(notifs[0].type, 'DISTRIBUTOR_APPROVED');
      assert.equal(notifs[0].entity_type, 'DISTRIBUTOR_PROFILE');
      assert.equal(notifs[0].entity_id, distId);
    });

    test('reject requires non-empty reason (UC15 A1) and records reason when valid', async () => {
      const distId = await insertDistributor({
        email: 'reject@dist.test',
        fullName: 'Đại diện',
        companyName: 'Reject Corp',
        representativeName: 'Đại diện',
        taxCode: '0606060606',
      });

      for (const badBody of [{ action: 'REJECT' }, { action: 'REJECT', reason: '   ' }]) {
        await assert.rejects(
          service.reviewDistributor(adminAId, distId, badBody),
          isAdminError(400, 'REJECTION_REASON_MANDATORY'),
        );
      }

      const rejected = await service.reviewDistributor(adminAId, distId, {
        action: 'REJECT',
        reason: '  Mã số thuế không khớp giấy phép kinh doanh.  ',
      });
      assert.equal(rejected.approvalStatus, 'REJECTED');
      assert.equal(rejected.rejectionReason, 'Mã số thuế không khớp giấy phép kinh doanh.');
      assert.equal(rejected.reviewedBy, adminAId);

      const notifs = (
        await pool.query('SELECT type, message FROM notifications WHERE user_id = $1', [distId])
      ).rows;
      assert.equal(notifs.length, 1);
      assert.equal(notifs[0].type, 'DISTRIBUTOR_REJECTED');
      assert.match(notifs[0].message, /Mã số thuế không khớp/);
    });

    test('concurrent reviews on the same distributor: one succeeds, second gets 409 ALREADY_REVIEWED', async () => {
      const distId = await insertDistributor({
        email: 'race@dist.test',
        fullName: 'Race Rep',
        companyName: 'Race Studio',
        representativeName: 'Race Rep',
        taxCode: '0707070707',
      });

      const results = await Promise.allSettled([
        service.reviewDistributor(adminAId, distId, { action: 'APPROVE' }),
        service.reviewDistributor(adminBId, distId, {
          action: 'REJECT',
          reason: 'Từ chối đồng thời',
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);

      const err = (rejected[0] as PromiseRejectedResult).reason;
      assert.ok(err instanceof DistributorAdminError);
      assert.equal(err.status, 409);
      assert.equal(err.code, 'ALREADY_REVIEWED');

      const audits = await pool.query(
        `SELECT count(*)::int AS cnt FROM audit_log
         WHERE entity_type = 'DISTRIBUTOR_PROFILE' AND entity_id = $1`,
        [distId],
      );
      assert.equal(audits.rows[0].cnt, 1);
    });
  });

  // --------------------------------------------------------------------------- UC16
  describe('UC16 - Film approval', () => {
    test('hides DRAFT movies and movies from non-ACTIVE distributors in list, counts, and detail', async () => {
      const activeDistId = await insertDistributor({
        email: 'active@dist.test',
        fullName: 'Active Rep',
        companyName: 'Active Pictures',
        representativeName: 'Active Rep',
        taxCode: '1111111111',
        approvalStatus: 'ACTIVE',
        reviewedBy: adminAId,
      });
      const pendingDistId = await insertDistributor({
        email: 'pending@dist.test',
        fullName: 'Pending Rep',
        companyName: 'Pending Pictures',
        representativeName: 'Pending Rep',
        taxCode: '2222222222',
        approvalStatus: 'PENDING_APPROVAL',
      });
      const rejectedDistId = await insertDistributor({
        email: 'rej@dist.test',
        fullName: 'Rejected Rep',
        companyName: 'Rejected Pictures',
        representativeName: 'Rejected Rep',
        taxCode: '3333333333',
        approvalStatus: 'REJECTED',
        rejectionReason: 'Không đạt',
        reviewedBy: adminAId,
      });

      const visiblePendingId = await insertMovie({
        distributorId: activeDistId,
        title: 'Phim Chờ Duyệt Hợp Lệ',
        status: 'PENDING',
        genres: ['Tâm Lý', 'Hành Động'],
      });
      const draftMovieId = await insertMovie({
        distributorId: activeDistId,
        title: 'Phim Nháp',
        status: 'DRAFT',
      });
      const inactiveDistMovieId = await insertMovie({
        distributorId: pendingDistId,
        title: 'Phim Nhà Phát Hành Chờ Duyệt',
        status: 'PENDING',
      });
      await insertMovie({
        distributorId: rejectedDistId,
        title: 'Phim Nhà Phát Hành Bị Từ Chối',
        status: 'PENDING',
      });

      const list = await service.listMovies({ status: 'PENDING' });
      assert.equal(list.data.length, 1);
      assert.equal(list.data[0]!.id, visiblePendingId);
      assert.equal(list.data[0]!.distributorName, 'Active Pictures');
      assert.deepEqual(list.data[0]!.genres, ['Hành Động', 'Tâm Lý']);
      assert.equal(list.data[0]!.releaseDate, '2026-11-18');
      assert.deepEqual(list.counts, { PENDING: 1, APPROVED: 0, REJECTED: 0 });

      await assert.rejects(service.getMovie(draftMovieId), isAdminError(404, 'MOVIE_NOT_FOUND'));
      await assert.rejects(
        service.getMovie(inactiveDistMovieId),
        isAdminError(404, 'MOVIE_NOT_FOUND'),
      );
    });

    test('reviewMovie rejects DRAFT with 404 and non-ACTIVE distributor with 403', async () => {
      const activeDistId = await insertDistributor({
        email: 'active2@dist.test',
        fullName: 'Active Rep',
        companyName: 'Active Studio 2',
        representativeName: 'Active Rep',
        taxCode: '4444444444',
        approvalStatus: 'ACTIVE',
        reviewedBy: adminAId,
      });
      const pendingDistId = await insertDistributor({
        email: 'pending2@dist.test',
        fullName: 'Pending Rep',
        companyName: 'Pending Studio 2',
        representativeName: 'Pending Rep',
        taxCode: '5555555555',
        approvalStatus: 'PENDING_APPROVAL',
      });

      const draftId = await insertMovie({
        distributorId: activeDistId,
        title: 'Draft Only',
        status: 'DRAFT',
      });
      const nonActiveMovieId = await insertMovie({
        distributorId: pendingDistId,
        title: 'Blocked By Distributor Status',
        status: 'PENDING',
      });

      await assert.rejects(
        service.reviewMovie(adminAId, draftId, { action: 'APPROVE' }),
        isAdminError(404, 'MOVIE_NOT_FOUND'),
      );
      await assert.rejects(
        service.reviewMovie(adminAId, nonActiveMovieId, { action: 'APPROVE' }),
        isAdminError(403, 'DISTRIBUTOR_NOT_ACTIVE'),
      );
    });

    test('approve publishes movie so CatalogService.listMovies returns it immediately', async () => {
      const distId = await insertDistributor({
        email: 'pub@dist.test',
        fullName: 'Publisher',
        companyName: 'Galaxy Cinema',
        representativeName: 'Publisher',
        taxCode: '6666666666',
        approvalStatus: 'ACTIVE',
        reviewedBy: adminAId,
      });
      const movieId = await insertMovie({
        distributorId: distId,
        title: 'Hành Tinh Mới',
        status: 'PENDING',
        releaseDate: '2026-11-18',
        genres: ['Khoa Học Viễn Tưởng'],
      });

      const beforeCatalog = await catalogService.listMovies({ group: 'NOW_SHOWING' });
      assert.equal(beforeCatalog.data.length, 0);

      const approved = await service.reviewMovie(adminAId, movieId, { action: 'APPROVE' });
      assert.equal(approved.status, 'APPROVED');
      assert.equal(approved.rejectionReason, null);
      assert.equal(approved.reviewedBy, adminAId);

      const afterCatalog = await catalogService.listMovies({ group: 'NOW_SHOWING' });
      assert.equal(afterCatalog.data.length, 1);
      assert.equal(afterCatalog.data[0]!.id, movieId);
      assert.equal(afterCatalog.data[0]!.title, 'Hành Tinh Mới');

      const audits = await pool.query(
        `SELECT action, actor_id::text
         FROM audit_log WHERE entity_type = 'MOVIE' AND entity_id = $1`,
        [movieId],
      );
      assert.equal(audits.rows.length, 1);
      assert.equal(audits.rows[0].action, 'MOVIE_APPROVED');

      const notifs = await pool.query(
        'SELECT user_id::text, type, entity_id::text FROM notifications WHERE user_id = $1',
        [distId],
      );
      assert.equal(notifs.rows.length, 1);
      assert.equal(notifs.rows[0].type, 'MOVIE_APPROVED');
      assert.equal(notifs.rows[0].entity_id, movieId);
    });

    test('reject requires reason (UC16 A1) and concurrent reviews return 409 ALREADY_REVIEWED (UC16 A3)', async () => {
      const distId = await insertDistributor({
        email: 'race-film@dist.test',
        fullName: 'Rep',
        companyName: 'Race Films',
        representativeName: 'Rep',
        taxCode: '7777777777',
        approvalStatus: 'ACTIVE',
        reviewedBy: adminAId,
      });
      const movieId = await insertMovie({
        distributorId: distId,
        title: 'Phim Tranh Chấp',
        status: 'PENDING',
      });

      await assert.rejects(
        service.reviewMovie(adminAId, movieId, { action: 'REJECT', reason: '   ' }),
        isAdminError(400, 'REJECTION_REASON_MANDATORY'),
      );

      const results = await Promise.allSettled([
        service.reviewMovie(adminAId, movieId, {
          action: 'REJECT',
          reason: 'Poster chưa đạt chuẩn.',
        }),
        service.reviewMovie(adminBId, movieId, { action: 'APPROVE' }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);

      const err = (rejected[0] as PromiseRejectedResult).reason;
      assert.ok(err instanceof DistributorAdminError);
      assert.equal(err.status, 409);
      assert.equal(err.code, 'ALREADY_REVIEWED');
    });

    test('validates IDs, query params, CUSTOMER user isolation, and REJECT audit_log / URL sanitization', async () => {
      const cusId = await insertUser('CUSTOMER', 'cus-only@example.com', 'Khách Hàng');
      const distId = await insertDistributor({
        email: 'xss@dist.test',
        fullName: 'Rep',
        companyName: 'Edge Studio',
        representativeName: 'Rep',
        taxCode: '0808080808',
        approvalStatus: 'ACTIVE',
        reviewedBy: adminAId,
      });
      const movieId = await insertMovie({
        distributorId: distId,
        title: 'Phim URL Xấu',
        status: 'PENDING',
        posterPath: '/\\evil.example/poster.png',
        trailerUrl: 'javascript:alert(1)',
      });

      const fetchedMovie = await service.getMovie(movieId);
      assert.equal(fetchedMovie.posterUrl, null);
      assert.equal(fetchedMovie.trailerUrl, null);

      const rejectedMovie = await service.reviewMovie(adminAId, movieId, {
        action: 'REJECT',
        reason: 'Thiếu poster chuẩn',
      });
      assert.equal(rejectedMovie.status, 'REJECTED');
      assert.equal(rejectedMovie.rejectionReason, 'Thiếu poster chuẩn');

      const audits = await pool.query(
        `SELECT action, reason FROM audit_log WHERE entity_type = 'MOVIE' AND entity_id = $1`,
        [movieId],
      );
      assert.equal(audits.rows[0]?.action, 'MOVIE_REJECTED');
      assert.equal(audits.rows[0]?.reason, 'Thiếu poster chuẩn');

      const notifs = await pool.query(
        'SELECT type, message FROM notifications WHERE user_id = $1',
        [distId],
      );
      assert.equal(notifs.rows[0]?.type, 'MOVIE_REJECTED');
      assert.match(notifs.rows[0]?.message ?? '', /Thiếu poster chuẩn/);

      await assert.rejects(
        service.getDistributor(cusId),
        isAdminError(404, 'DISTRIBUTOR_NOT_FOUND'),
      );
      await assert.rejects(
        service.reviewDistributor(adminAId, cusId, { action: 'APPROVE' }),
        isAdminError(404, 'DISTRIBUTOR_NOT_FOUND'),
      );
      await assert.rejects(
        service.getDistributor('999999'),
        isAdminError(404, 'DISTRIBUTOR_NOT_FOUND'),
      );
      for (const badId of ['0', '-1', 'abc', '9223372036854775808']) {
        await assert.rejects(service.getDistributor(badId), isAdminError(400, 'VALIDATION_ERROR'));
        await assert.rejects(service.getMovie(badId), isAdminError(400, 'VALIDATION_ERROR'));
      }
      await assert.rejects(
        service.listMovies({ status: 'DRAFT' }),
        isAdminError(400, 'VALIDATION_ERROR'),
      );
      await assert.rejects(
        service.listDistributors({ page: '0', limit: '101' }),
        isAdminError(400, 'VALIDATION_ERROR'),
      );
    });
  });
});
