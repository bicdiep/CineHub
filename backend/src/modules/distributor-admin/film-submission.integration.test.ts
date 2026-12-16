import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import pg from 'pg';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import { JPEG_BYTES, PNG_BYTES } from '../accounts-permissions/test-fixtures/image-bytes.js';
import { PgFilmSubmissionRepository } from './film-submission.repository.js';
import { FilmSubmissionService } from './film-submission.service.js';
import { FilmSubmissionError } from './film-submission.types.js';
import { PosterStorage } from './poster.storage.js';

const url = process.env.TEST_DATABASE_URL;
const VN_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+07:00$/;

if (!url) {
  test(
    'UC11 Film Submission on real PostgreSQL',
    { skip: 'TEST_DATABASE_URL is not set' },
    () => {},
  );
} else {
  describe('UC11 Film Submission on real PostgreSQL', { concurrency: false }, () => {
    const schema = 'film_submit_' + randomUUID().replaceAll('-', '');
    let adminPool: pg.Pool;
    let pool: pg.Pool;
    let posterDir: string;
    let posterStorage: PosterStorage;
    let service: FilmSubmissionService;

    let adminId: string;
    let activeDistA: AuthContext;
    let activeDistB: AuthContext;
    let pendingDist: AuthContext;
    let genreActionId: string;
    let genreRomanceId: string;

    async function insertDistributor(
      email: string,
      taxCode: string,
      approvalStatus: 'ACTIVE' | 'PENDING_APPROVAL' | 'REJECTED',
    ): Promise<AuthContext> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users(role, full_name, email, phone, password_hash, status)
         VALUES('DISTRIBUTOR', $1, $2, '0901234567', 'hash-not-used', 'ACTIVE')
         RETURNING id::text AS id`,
        [email, email],
      );
      const userId = rows[0]!.id;
      await pool.query(
        `INSERT INTO distributor_profiles(user_id, company_name, representative_name, tax_code, approval_status)
         VALUES($1, $2, $3, $4, $5)`,
        [userId, `Công ty ${email}`, 'Đại diện', taxCode, approvalStatus],
      );
      return {
        userId,
        jti: `jti-${userId}`,
        role: 'DISTRIBUTOR',
        distributorStatus: approvalStatus,
      };
    }

    before(async () => {
      if (!/test/i.test(new URL(url).pathname)) {
        throw new Error('Use an explicitly named test database');
      }
      posterDir = await mkdtemp(path.join(tmpdir(), 'cinehub-uc11-pg-'));
      posterStorage = new PosterStorage(posterDir);
      adminPool = new pg.Pool({ connectionString: url, max: 1 });
      await adminPool.query('CREATE SCHEMA ' + schema);
      pool = new pg.Pool({ connectionString: url, options: '-c search_path=' + schema, max: 10 });
      const schemaSql = await readFile(
        new URL('./test-fixtures/distributor-admin-schema.sql', import.meta.url),
        'utf8',
      );
      await pool.query(schemaSql);
      service = new FilmSubmissionService(pool, new PgFilmSubmissionRepository(), posterStorage);
    });

    beforeEach(async () => {
      await pool.query(
        'TRUNCATE audit_log, notifications, movie_genres, movies, genres, distributor_profiles, users RESTART IDENTITY CASCADE',
      );
      const adminRes = await pool.query<{ id: string }>(
        `INSERT INTO users(role, full_name, email, phone, password_hash, status)
         VALUES('ADMIN', 'Admin CineHub', 'admin@example.test', '0911111111', 'hash', 'ACTIVE')
         RETURNING id::text AS id`,
      );
      adminId = adminRes.rows[0]!.id;
      activeDistA = await insertDistributor('dist-a@example.test', '0310000001', 'ACTIVE');
      activeDistB = await insertDistributor('dist-b@example.test', '0310000002', 'ACTIVE');
      pendingDist = await insertDistributor(
        'dist-p@example.test',
        '0310000003',
        'PENDING_APPROVAL',
      );

      const g1 = await pool.query<{ id: string }>(
        `INSERT INTO genres(name) VALUES('Hành động') RETURNING id::text AS id`,
      );
      const g2 = await pool.query<{ id: string }>(
        `INSERT INTO genres(name) VALUES('Tình cảm') RETURNING id::text AS id`,
      );
      genreActionId = g1.rows[0]!.id;
      genreRomanceId = g2.rows[0]!.id;
    });

    after(async () => {
      await pool?.end();
      await adminPool?.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await adminPool?.end();
      if (posterDir) await rm(posterDir, { recursive: true, force: true });
    });

    test('persists DRAFT without admin notification, then submits PENDING with genres, audit_log and notification', async () => {
      const { posterUrl } = await service.uploadPoster(activeDistA, PNG_BYTES);

      const draft = await service.createMovie(activeDistA, {
        title: 'Chuyến Tàu Đêm',
        durationMin: 112,
        ageRating: 'T13',
        genreIds: [genreActionId],
        synopsis: 'Bản nháp đầu tiên',
        trailerUrl: null,
        posterUrl: null,
        isDraft: true,
      });

      assert.equal(draft.status, 'DRAFT');
      assert.equal(draft.ageRating, 'T13');
      assert.match(draft.createdAt, VN_ISO_RE);

      const notifAfterDraft = await pool.query('SELECT count(*)::int AS cnt FROM notifications');
      assert.equal(notifAfterDraft.rows[0].cnt, 0);

      // Update draft -> submit PENDING
      const submitted = await service.updateMovie(activeDistA, draft.id, {
        title: 'Chuyến Tàu Đêm',
        durationMin: 115,
        ageRating: 'T16',
        genreIds: [genreActionId, genreRomanceId],
        synopsis: 'Tóm tắt hoàn chỉnh sau khi chỉnh sửa nháp.',
        trailerUrl: 'https://www.youtube.com/watch?v=test123',
        posterUrl,
        isDraft: false,
      });

      assert.equal(submitted.status, 'PENDING');
      assert.equal(submitted.ageRating, 'T16');
      assert.deepEqual(submitted.genres, ['Hành động', 'Tình cảm']);

      const notifAfterSubmit = await pool.query<{ user_id: string; type: string }>(
        'SELECT user_id::text AS user_id, type FROM notifications',
      );
      assert.equal(notifAfterSubmit.rows.length, 1);
      assert.equal(notifAfterSubmit.rows[0]?.user_id, adminId);
      assert.equal(notifAfterSubmit.rows[0]?.type, 'FILM_SUBMITTED');

      const auditRows = await pool.query<{ action: string }>(
        'SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id ASC',
        [draft.id],
      );
      assert.deepEqual(
        auditRows.rows.map((r) => r.action),
        ['MOVIE_DRAFT_CREATED', 'MOVIE_SUBMITTED'],
      );
    });

    test('enforces ux_movies_distributor_title per distributor and allows same title across distributors', async () => {
      const { posterUrl: posterA } = await service.uploadPoster(activeDistA, PNG_BYTES);
      const { posterUrl: posterB } = await service.uploadPoster(activeDistB, JPEG_BYTES);

      await service.createMovie(activeDistA, {
        title: 'Bình Minh Phương Nam',
        durationMin: 100,
        ageRating: 'P',
        genreIds: [genreActionId],
        synopsis: 'Tóm tắt A',
        trailerUrl: 'https://youtu.be/a',
        posterUrl: posterA,
        isDraft: false,
      });

      await assert.rejects(
        () =>
          service.createMovie(activeDistA, {
            title: '  bình minh phương nam ',
            durationMin: 95,
            ageRating: 'P',
            genreIds: [genreActionId],
            synopsis: 'Trùng tên',
            trailerUrl: null,
            posterUrl: null,
            isDraft: true,
          }),
        (err: unknown) =>
          err instanceof FilmSubmissionError &&
          err.status === 409 &&
          err.code === 'MOVIE_TITLE_DUPLICATE',
      );

      // Different distributor can reuse the same title
      const movieB = await service.createMovie(activeDistB, {
        title: 'Bình Minh Phương Nam',
        durationMin: 105,
        ageRating: 'T13',
        genreIds: [genreRomanceId],
        synopsis: 'Tóm tắt B',
        trailerUrl: 'https://youtu.be/b',
        posterUrl: posterB,
        isDraft: false,
      });
      assert.equal(movieB.status, 'PENDING');
    });

    test('blocks non-ACTIVE distributor, locks PENDING/APPROVED edits, and clears rejection on resubmit', async () => {
      await assert.rejects(
        () => service.listGenres(pendingDist),
        (err: unknown) =>
          err instanceof FilmSubmissionError &&
          err.status === 403 &&
          err.code === 'DISTRIBUTOR_NOT_ACTIVE',
      );

      const { posterUrl: oldPoster } = await service.uploadPoster(activeDistA, PNG_BYTES);
      const { posterUrl: newPoster } = await service.uploadPoster(activeDistA, JPEG_BYTES);

      const created = await service.createMovie(activeDistA, {
        title: 'Ánh Trăng Rừng',
        durationMin: 98,
        ageRating: 'P',
        genreIds: [genreRomanceId],
        synopsis: 'Bản gửi lần 1',
        trailerUrl: 'https://youtu.be/moon1',
        posterUrl: oldPoster,
        isDraft: false,
      });

      // Locked while PENDING
      await assert.rejects(
        () =>
          service.updateMovie(activeDistA, created.id, {
            title: 'Ánh Trăng Rừng',
            durationMin: 98,
            ageRating: 'P',
            genreIds: [genreRomanceId],
            synopsis: 'Cố sửa',
            trailerUrl: 'https://youtu.be/moon1',
            posterUrl: oldPoster,
            isDraft: false,
          }),
        (err: unknown) =>
          err instanceof FilmSubmissionError &&
          err.status === 400 &&
          err.code === 'CANNOT_EDIT_LOCKED_MOVIE',
      );

      // Simulate admin rejection in DB
      await pool.query(
        `UPDATE movies
            SET status = 'REJECTED',
                rejection_reason = 'Poster cần thay đổi',
                reviewed_by = $2,
                reviewed_at = now()
          WHERE id = $1`,
        [created.id, adminId],
      );

      const rejected = await service.getOwnMovie(activeDistA, created.id);
      assert.equal(rejected.reviewedByName, 'Admin CineHub');
      assert.ok(rejected.reviewedAt);
      assert.match(rejected.reviewedAt, VN_ISO_RE);

      const resubmitted = await service.updateMovie(activeDistA, created.id, {
        title: 'Ánh Trăng Rừng (Bản 2)',
        durationMin: 102,
        ageRating: 'T13',
        genreIds: [genreActionId],
        synopsis: 'Đã cập nhật poster mới và nội dung.',
        trailerUrl: 'https://youtu.be/moon2',
        posterUrl: newPoster,
        isDraft: false,
      });

      assert.equal(resubmitted.status, 'PENDING');
      assert.equal(resubmitted.rejectionReason, null);
      assert.equal(resubmitted.reviewedByName, null);
      assert.equal(resubmitted.reviewedAt, null);
      assert.equal(resubmitted.posterUrl, newPoster);
      // Old poster file removed after replacement
      assert.equal(await posterStorage.exists(oldPoster), false);
      assert.equal(await posterStorage.exists(newPoster), true);
    });
  });
}
