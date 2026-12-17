import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import type { Pool, PoolClient } from 'pg';
import { AccountsError } from '../accounts-permissions/accounts.types.js';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import { JPEG_BYTES, PNG_BYTES } from '../accounts-permissions/test-fixtures/image-bytes.js';
import type {
  FilmAuditLogEntry,
  IFilmSubmissionRepository,
  InsertMovieParams,
  LockedOwnMovieRow,
  UpdateMovieParams,
} from './film-submission.repository.js';
import {
  createFilmSubmissionRouter,
  filmSubmissionErrorHandler,
} from './film-submission.routes.js';
import { FilmSubmissionService } from './film-submission.service.js';
import type { DistributorMovie } from './film-submission.types.js';
import { PosterStorage } from './poster.storage.js';

const ACCOUNTS_BY_TOKEN: Record<string, AuthContext> = {
  active: { userId: '20', jti: 'j-20', role: 'DISTRIBUTOR', distributorStatus: 'ACTIVE' },
  pending: {
    userId: '21',
    jti: 'j-21',
    role: 'DISTRIBUTOR',
    distributorStatus: 'PENDING_APPROVAL',
  },
  rejected: { userId: '22', jti: 'j-22', role: 'DISTRIBUTOR', distributorStatus: 'REJECTED' },
  customer: { userId: '23', jti: 'j-23', role: 'CUSTOMER', distributorStatus: null },
};

function createStubPool(): Pool {
  const client = {
    query: async () => ({ rows: [] }),
    release: () => undefined,
  } as unknown as PoolClient;
  return { connect: async () => client } as unknown as Pool;
}

class StubFilmRepo implements IFilmSubmissionRepository {
  movies = new Map<string, DistributorMovie>();
  nextId = 500;
  notificationsCount = 0;

  async listGenres() {
    return [
      { id: '1', name: 'Hành động' },
      { id: '2', name: 'Tình cảm' },
    ];
  }
  async findExistingGenreIds(_db: unknown, genreIds: string[]) {
    return genreIds.filter((id) => id === '1' || id === '2');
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
    const m = this.movies.get(movieId);
    if (!m || m.distributorId !== distributorId) return null;
    return {
      id: m.id,
      distributor_id: m.distributorId,
      title: m.title,
      poster_path: m.posterUrl,
      status: m.status,
      rejection_reason: m.rejectionReason,
    };
  }
  async insertMovie(_tx: unknown, params: InsertMovieParams) {
    const id = String(++this.nextId);
    const now = '2026-12-01T12:00:00.000+07:00';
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
    existing.genres = genreIds.map((id) => (id === '1' ? 'Hành động' : 'Tình cảm'));
  }
  async listActiveAdminIds() {
    return ['1'];
  }
  async insertAdminNotifications() {
    this.notificationsCount += 1;
  }
  async insertAuditLog(_tx: unknown, _entry: FilmAuditLogEntry) {
    void _entry;
  }
}

describe('UC11 Film Submission HTTP routes', () => {
  let dir: string;
  let server: Server;
  let baseUrl: string;
  let repo: StubFilmRepo;

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cinehub-uc11-http-'));
    const storage = new PosterStorage(dir);
    repo = new StubFilmRepo();
    const service = new FilmSubmissionService(createStubPool(), repo, storage);

    const authenticate: RequestHandler = (req, _res, next) => {
      const token = String(req.headers['x-test-auth'] ?? '');
      const auth = ACCOUNTS_BY_TOKEN[token];
      if (!auth) {
        next(new AccountsError(401, 'SESSION_INVALID'));
        return;
      }
      req.auth = auth;
      next();
    };
    const requireCsrf: RequestHandler = (req, res, next) => {
      if (req.headers['x-csrf-token'] !== 'valid-csrf') {
        res.status(403).json({ error: { code: 'CSRF_INVALID' } });
        return;
      }
      next();
    };
    const requireRole =
      (...roles: AuthContext['role'][]): RequestHandler =>
      (req, res, next) => {
        if (!req.auth || !roles.includes(req.auth.role)) {
          res.status(403).json({ error: { code: 'FORBIDDEN' } });
          return;
        }
        next();
      };

    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use(
      '/api/v1',
      createFilmSubmissionRouter(service, { authenticate, requireCsrf, requireRole }),
    );
    app.use(((err, _req, res, next) => {
      if (err instanceof AccountsError) {
        res.status(err.status).json({ error: { code: err.code } });
        return;
      }
      next(err);
    }) as express.ErrorRequestHandler);
    app.use(filmSubmissionErrorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  test('rejects unauthenticated, non-distributor, and non-ACTIVE distributors', async () => {
    const anon = await fetch(`${baseUrl}/api/v1/distributor/genres`);
    assert.equal(anon.status, 401);

    const customer = await fetch(`${baseUrl}/api/v1/distributor/genres`, {
      headers: { 'x-test-auth': 'customer' },
    });
    assert.equal(customer.status, 403);

    const pending = await fetch(`${baseUrl}/api/v1/distributor/genres`, {
      headers: { 'x-test-auth': 'pending' },
    });
    assert.equal(pending.status, 403);
    const pendingBody = (await pending.json()) as { error: { code: string } };
    assert.equal(pendingBody.error.code, 'DISTRIBUTOR_NOT_ACTIVE');

    const rejected = await fetch(`${baseUrl}/api/v1/distributor/posters`, {
      method: 'POST',
      headers: {
        'x-test-auth': 'rejected',
        'x-csrf-token': 'valid-csrf',
        'content-type': 'image/png',
      },
      body: PNG_BYTES,
    });
    assert.equal(rejected.status, 403);
  });

  test('uploads poster, serves it via GET /api/v1/posters/:filename, saves draft and submits film', async () => {
    const uploadRes = await fetch(`${baseUrl}/api/v1/distributor/posters`, {
      method: 'POST',
      headers: {
        'x-test-auth': 'active',
        'x-csrf-token': 'valid-csrf',
        'content-type': 'image/jpeg',
      },
      body: JPEG_BYTES,
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as { data: { posterUrl: string } };
    assert.match(uploaded.data.posterUrl, /^\/api\/v1\/posters\/20-[0-9a-f-]{36}\.jpg$/);

    // Public poster endpoint serves image with nosniff + sandbox CSP
    const served = await fetch(`${baseUrl}${uploaded.data.posterUrl}`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/jpeg');
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff');

    // Save draft (isDraft: true)
    const draftRes = await fetch(`${baseUrl}/api/v1/distributor/movies`, {
      method: 'POST',
      headers: {
        'x-test-auth': 'active',
        'x-csrf-token': 'valid-csrf',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Chuyến Tàu Mùa Thu',
        durationMin: 112,
        ageRating: 'T13',
        genreIds: ['2'],
        synopsis: 'Hai người xa lạ gặp lại nhau sau mười năm.',
        trailerUrl: 'https://youtu.be/autumn-train',
        posterUrl: uploaded.data.posterUrl,
        isDraft: true,
      }),
    });
    assert.equal(draftRes.status, 201);
    const draft = (await draftRes.json()) as { data: DistributorMovie };
    assert.equal(draft.data.status, 'DRAFT');
    assert.equal(repo.notificationsCount, 0);

    // Submit the draft (isDraft: false)
    const submitRes = await fetch(`${baseUrl}/api/v1/distributor/movies/${draft.data.id}`, {
      method: 'PUT',
      headers: {
        'x-test-auth': 'active',
        'x-csrf-token': 'valid-csrf',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Chuyến Tàu Mùa Thu',
        durationMin: 112,
        ageRating: 'T13',
        genreIds: ['2'],
        synopsis: 'Hai người xa lạ gặp lại nhau sau mười năm.',
        trailerUrl: 'https://youtu.be/autumn-train',
        posterUrl: uploaded.data.posterUrl,
        isDraft: false,
      }),
    });
    assert.equal(submitRes.status, 200);
    const submitted = (await submitRes.json()) as { data: DistributorMovie };
    assert.equal(submitted.data.status, 'PENDING');
    assert.equal(repo.notificationsCount, 1);

    // Locked PENDING film cannot be edited
    const lockedRes = await fetch(`${baseUrl}/api/v1/distributor/movies/${draft.data.id}`, {
      method: 'PUT',
      headers: {
        'x-test-auth': 'active',
        'x-csrf-token': 'valid-csrf',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Chuyến Tàu Mùa Thu (Sửa)',
        durationMin: 112,
        ageRating: 'T13',
        genreIds: ['2'],
        synopsis: 'Sửa lại',
        trailerUrl: 'https://youtu.be/autumn-train',
        posterUrl: uploaded.data.posterUrl,
        isDraft: false,
      }),
    });
    assert.equal(lockedRes.status, 400);
    const lockedBody = (await lockedRes.json()) as { error: { code: string } };
    assert.equal(lockedBody.error.code, 'CANNOT_EDIT_LOCKED_MOVIE');
  });

  test('CH139-BUG-13: 2 MB poster upload with expired session returns 401 cleanly through proxy', async () => {
    const targetPort = Number(new URL(baseUrl).port);
    const proxyServer = http.createServer((clientReq, clientRes) => {
      const upstream = http.request(
        {
          hostname: '127.0.0.1',
          port: targetPort,
          path: clientReq.url,
          method: clientReq.method,
          headers: clientReq.headers,
        },
        (upstreamRes) => {
          clientRes.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          upstreamRes.pipe(clientRes);
        },
      );
      upstream.on('error', (err) => {
        if (!clientRes.headersSent) clientRes.writeHead(502);
        clientRes.end(err.message);
      });
      clientReq.pipe(upstream);
    });
    await new Promise<void>((resolve) => proxyServer.listen(0, '127.0.0.1', () => resolve()));
    const proxyPort = (proxyServer.address() as AddressInfo).port;

    try {
      const largePng = Buffer.alloc(2 * 1024 * 1024, 0xaa);
      PNG_BYTES.copy(largePng, 0);
      const res = await fetch(`http://127.0.0.1:${proxyPort}/api/v1/distributor/posters`, {
        method: 'POST',
        headers: {
          'x-test-auth': 'expired',
          'x-csrf-token': 'valid-csrf',
          'content-type': 'image/png',
        },
        body: largePng,
      });
      assert.equal(res.status, 401);
      const body = (await res.json()) as { error: { code: string } };
      assert.equal(body.error.code, 'SESSION_INVALID');
    } finally {
      await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    }
  });
});
