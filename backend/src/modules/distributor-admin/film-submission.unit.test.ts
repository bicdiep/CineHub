import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Pool, PoolClient } from 'pg';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import {
  JPEG_BYTES,
  PNG_BYTES,
  WEBP_BYTES,
} from '../accounts-permissions/test-fixtures/image-bytes.js';
import type {
  FilmAuditLogEntry,
  IFilmSubmissionRepository,
  InsertMovieParams,
  LockedOwnMovieRow,
  UpdateMovieParams,
} from './film-submission.repository.js';
import { FilmSubmissionService } from './film-submission.service.js';
import {
  FilmSubmissionError,
  parseFilmSubmissionInput,
  parseMovieId,
} from './film-submission.types.js';
import type { DistributorMovie } from './film-submission.types.js';
import { POSTER_MAX_BYTES, PosterStorage } from './poster.storage.js';

const ACTIVE_DISTRIBUTOR: AuthContext = {
  userId: '10',
  jti: 'jti-10',
  role: 'DISTRIBUTOR',
  distributorStatus: 'ACTIVE',
};

const PENDING_DISTRIBUTOR: AuthContext = {
  userId: '11',
  jti: 'jti-11',
  role: 'DISTRIBUTOR',
  distributorStatus: 'PENDING_APPROVAL',
};

const REJECTED_DISTRIBUTOR: AuthContext = {
  userId: '12',
  jti: 'jti-12',
  role: 'DISTRIBUTOR',
  distributorStatus: 'REJECTED',
};

function createFakePool(): Pool {
  const client = {
    query: async () => ({ rows: [] }),
    release: () => undefined,
  } as unknown as PoolClient;
  return {
    connect: async () => client,
  } as unknown as Pool;
}

class InMemoryFilmRepo implements IFilmSubmissionRepository {
  movies = new Map<string, DistributorMovie>();
  nextId = 100;
  auditLogs: FilmAuditLogEntry[] = [];
  notifications: { adminIds: string[]; movieId: string; type: string; message: string }[] = [];
  validGenres = new Map<string, string>([
    ['1', 'Hành động'],
    ['2', 'Tình cảm'],
  ]);

  async listGenres() {
    return Array.from(this.validGenres.entries()).map(([id, name]) => ({ id, name }));
  }

  async findExistingGenreIds(_db: unknown, genreIds: string[]) {
    return genreIds.filter((id) => this.validGenres.has(id));
  }

  async findDistributorMovieById(_db: unknown, distributorId: string, movieId: string) {
    const movie = this.movies.get(movieId);
    return movie && movie.distributorId === distributorId ? movie : null;
  }

  async listDistributorMovies(_db: unknown, distributorId: string) {
    return Array.from(this.movies.values()).filter((m) => m.distributorId === distributorId);
  }

  async hasDuplicateTitle(
    _db: unknown,
    distributorId: string,
    title: string,
    excludeMovieId?: string,
  ) {
    const target = title.trim().toLowerCase();
    return Array.from(this.movies.values()).some(
      (m) =>
        m.distributorId === distributorId &&
        m.title.trim().toLowerCase() === target &&
        m.id !== excludeMovieId,
    );
  }

  async lockOwnMovieForUpdate(
    _tx: unknown,
    distributorId: string,
    movieId: string,
  ): Promise<LockedOwnMovieRow | null> {
    const movie = this.movies.get(movieId);
    if (!movie || movie.distributorId !== distributorId) return null;
    return {
      id: movie.id,
      distributor_id: movie.distributorId,
      title: movie.title,
      poster_path: movie.posterUrl,
      status: movie.status,
      rejection_reason: movie.rejectionReason,
    };
  }

  async insertMovie(_tx: unknown, params: InsertMovieParams) {
    const id = String(++this.nextId);
    const now = '2026-12-01T10:00:00.000+07:00';
    this.movies.set(id, {
      id,
      distributorId: params.distributorId,
      title: params.title,
      durationMin: params.durationMin,
      ageRating: params.ageRating,
      genreIds: [],
      genres: [],
      synopsis: params.synopsis,
      trailerUrl: params.trailerUrl,
      posterUrl: params.posterPath,
      status: params.status,
      rejectionReason: null,
      reviewedByName: null,
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  async updateMovie(_tx: unknown, params: UpdateMovieParams) {
    const existing = this.movies.get(params.movieId);
    if (!existing) return;
    this.movies.set(params.movieId, {
      ...existing,
      title: params.title,
      durationMin: params.durationMin,
      ageRating: params.ageRating,
      synopsis: params.synopsis,
      trailerUrl: params.trailerUrl,
      posterUrl: params.posterPath,
      status: params.status,
      rejectionReason: params.clearReview ? null : existing.rejectionReason,
      reviewedByName: params.clearReview ? null : existing.reviewedByName,
      reviewedAt: params.clearReview ? null : existing.reviewedAt,
    });
  }

  async replaceMovieGenres(_tx: unknown, movieId: string, genreIds: string[]) {
    const existing = this.movies.get(movieId);
    if (!existing) return;
    existing.genreIds = genreIds;
    existing.genres = genreIds.map((id) => this.validGenres.get(id) ?? '');
  }

  async listActiveAdminIds() {
    return ['1', '2'];
  }

  async insertAdminNotifications(
    _tx: unknown,
    adminIds: string[],
    movieId: string,
    type: string,
    message: string,
  ) {
    this.notifications.push({ adminIds, movieId, type, message });
  }

  async insertAuditLog(_tx: unknown, entry: FilmAuditLogEntry) {
    this.auditLogs.push(entry);
  }
}

describe('UC11 Film Submission validation & service rules', () => {
  let dir: string;
  let storage: PosterStorage;

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cinehub-uc11-unit-'));
    storage = new PosterStorage(dir);
  });

  after(() => rm(dir, { recursive: true, force: true }));

  test('parseFilmSubmissionInput accepts partial Draft and requires full fields on Submit', () => {
    const draft = parseFilmSubmissionInput({
      title: 'Phim Nháp 1',
      durationMin: 95,
      ageRating: 'T13',
      genreIds: [],
      synopsis: '',
      trailerUrl: null,
      posterUrl: null,
      isDraft: true,
    });
    assert.equal(draft.isDraft, true);
    assert.equal(draft.ageRating, 'T13');

    assert.throws(
      () =>
        parseFilmSubmissionInput({
          title: 'Phim Gửi Thiếu',
          durationMin: 95,
          ageRating: 'T13',
          genreIds: [],
          synopsis: '',
          trailerUrl: null,
          posterUrl: null,
          isDraft: false,
        }),
      (err: unknown) => err instanceof FilmSubmissionError && err.code === 'VALIDATION_ERROR',
    );
  });

  test('parseFilmSubmissionInput rejects negative running time, invalid trailer URL, and unknown keys', () => {
    assert.throws(
      () =>
        parseFilmSubmissionInput({
          title: 'Phim Sai Thời Lượng',
          durationMin: 0,
          ageRating: 'P',
          genreIds: ['1'],
          synopsis: 'Tóm tắt',
          trailerUrl: 'https://youtu.be/abc',
          posterUrl: '/api/v1/posters/10-00000000-0000-0000-0000-000000000000.png',
          isDraft: false,
        }),
      (err: unknown) => err instanceof FilmSubmissionError && err.code === 'VALIDATION_ERROR',
    );

    assert.throws(
      () =>
        parseFilmSubmissionInput({
          title: 'Phim Sai Trailer',
          durationMin: 100,
          ageRating: 'P',
          genreIds: ['1'],
          synopsis: 'Tóm tắt',
          trailerUrl: 'javascript:alert(1)',
          posterUrl: null,
          isDraft: true,
        }),
      (err: unknown) => err instanceof FilmSubmissionError && err.code === 'VALIDATION_ERROR',
    );

    assert.throws(
      () => parseMovieId('abc'),
      (err: unknown) => err instanceof FilmSubmissionError && err.code === 'VALIDATION_ERROR',
    );
  });

  test('blocks non-ACTIVE distributors (PENDING_APPROVAL / REJECTED) per UC02 step 7', async () => {
    const repo = new InMemoryFilmRepo();
    const service = new FilmSubmissionService(createFakePool(), repo, storage);

    await assert.rejects(
      () => service.listGenres(PENDING_DISTRIBUTOR),
      (err: unknown) =>
        err instanceof FilmSubmissionError &&
        err.status === 403 &&
        err.code === 'DISTRIBUTOR_NOT_ACTIVE',
    );
    await assert.rejects(
      () => service.uploadPoster(REJECTED_DISTRIBUTOR, PNG_BYTES),
      (err: unknown) =>
        err instanceof FilmSubmissionError &&
        err.status === 403 &&
        err.code === 'DISTRIBUTOR_NOT_ACTIVE',
    );
  });

  test('uploadPoster enforces JPG/PNG magic bytes and 5 MB limit', async () => {
    const repo = new InMemoryFilmRepo();
    const service = new FilmSubmissionService(createFakePool(), repo, storage);

    const uploaded = await service.uploadPoster(ACTIVE_DISTRIBUTOR, JPEG_BYTES);
    assert.match(uploaded.posterUrl, /^\/api\/v1\/posters\/10-[0-9a-f-]{36}\.jpg$/);

    await assert.rejects(
      () => service.uploadPoster(ACTIVE_DISTRIBUTOR, WEBP_BYTES),
      (err: unknown) => err instanceof FilmSubmissionError && err.code === 'INVALID_POSTER',
    );

    const tooLarge = Buffer.concat([PNG_BYTES, Buffer.alloc(POSTER_MAX_BYTES)]);
    await assert.rejects(
      () => service.uploadPoster(ACTIVE_DISTRIBUTOR, tooLarge),
      (err: unknown) =>
        err instanceof FilmSubmissionError &&
        err.status === 413 &&
        err.code === 'PAYLOAD_TOO_LARGE',
    );
  });

  test('createMovie: Draft skips admin notification, Submit notifies admins and rejects duplicates', async () => {
    const repo = new InMemoryFilmRepo();
    const service = new FilmSubmissionService(createFakePool(), repo, storage);
    const { posterUrl } = await service.uploadPoster(ACTIVE_DISTRIBUTOR, PNG_BYTES);

    const draft = await service.createMovie(ACTIVE_DISTRIBUTOR, {
      title: 'Bản Nháp Đầu Tiên',
      durationMin: 110,
      ageRating: 'T13',
      genreIds: ['1'],
      synopsis: 'Đang viết nháp',
      trailerUrl: null,
      posterUrl: null,
      isDraft: true,
    });
    assert.equal(draft.status, 'DRAFT');
    assert.equal(repo.notifications.length, 0);

    const submitted = await service.createMovie(ACTIVE_DISTRIBUTOR, {
      title: 'Phim Gửi Duyệt',
      durationMin: 120,
      ageRating: 'T16',
      genreIds: ['1', '2'],
      synopsis: 'Tóm tắt đầy đủ cho phim gửi duyệt.',
      trailerUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      posterUrl,
      isDraft: false,
    });
    assert.equal(submitted.status, 'PENDING');
    assert.equal(repo.notifications.length, 1);
    assert.deepEqual(repo.notifications[0]?.adminIds, ['1', '2']);

    // UC11 A2: duplicate title (case-insensitive)
    await assert.rejects(
      () =>
        service.createMovie(ACTIVE_DISTRIBUTOR, {
          title: '  phim gửi duyệt ',
          durationMin: 100,
          ageRating: 'P',
          genreIds: ['1'],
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
  });

  test('updateMovie: locks PENDING/APPROVED films and allows editing DRAFT/REJECTED (UC11 A5)', async () => {
    const repo = new InMemoryFilmRepo();
    const service = new FilmSubmissionService(createFakePool(), repo, storage);
    const { posterUrl } = await service.uploadPoster(ACTIVE_DISTRIBUTOR, PNG_BYTES);

    const draft = await service.createMovie(ACTIVE_DISTRIBUTOR, {
      title: 'Phim Sửa Nháp',
      durationMin: 105,
      ageRating: 'P',
      genreIds: ['1'],
      synopsis: 'Nháp ban đầu',
      trailerUrl: 'https://youtu.be/test1',
      posterUrl,
      isDraft: true,
    });

    // Submit the draft -> becomes PENDING
    const submitted = await service.updateMovie(ACTIVE_DISTRIBUTOR, draft.id, {
      title: 'Phim Sửa Nháp',
      durationMin: 108,
      ageRating: 'T13',
      genreIds: ['1', '2'],
      synopsis: 'Bản hoàn chỉnh',
      trailerUrl: 'https://youtu.be/test1',
      posterUrl,
      isDraft: false,
    });
    assert.equal(submitted.status, 'PENDING');
    assert.equal(repo.notifications.length, 1);

    // Editing PENDING film must fail with 400 CANNOT_EDIT_LOCKED_MOVIE
    await assert.rejects(
      () =>
        service.updateMovie(ACTIVE_DISTRIBUTOR, draft.id, {
          title: 'Cố Sửa Khi Đang Chờ Duyệt',
          durationMin: 108,
          ageRating: 'T13',
          genreIds: ['1'],
          synopsis: 'Không được phép',
          trailerUrl: 'https://youtu.be/test1',
          posterUrl,
          isDraft: false,
        }),
      (err: unknown) =>
        err instanceof FilmSubmissionError &&
        err.status === 400 &&
        err.code === 'CANNOT_EDIT_LOCKED_MOVIE',
    );

    // Simulate admin rejection -> distributor can edit and resubmit
    const stored = repo.movies.get(draft.id)!;
    stored.status = 'REJECTED';
    stored.rejectionReason = 'Poster chưa rõ nét';

    const resubmitted = await service.updateMovie(ACTIVE_DISTRIBUTOR, draft.id, {
      title: 'Phim Sửa Nháp (Bản 2)',
      durationMin: 108,
      ageRating: 'T13',
      genreIds: ['1', '2'],
      synopsis: 'Đã sửa theo góp ý của quản trị viên',
      trailerUrl: 'https://youtu.be/test2',
      posterUrl,
      isDraft: false,
    });
    assert.equal(resubmitted.status, 'PENDING');
    assert.equal(resubmitted.rejectionReason, null);
    assert.equal(repo.notifications.length, 2);
  });
});
