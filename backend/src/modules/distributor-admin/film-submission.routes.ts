import express, { Router } from 'express';
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type { FilmSubmissionService } from './film-submission.service.js';
import { FilmSubmissionError } from './film-submission.types.js';
import { POSTER_MAX_BYTES, POSTER_MIME_TYPES } from './poster.storage.js';

const MAX_AUTH_ERROR_DRAIN_BYTES = POSTER_MAX_BYTES + 64 * 1024;

/**
 * Drains an unconsumed upload stream (without buffering) before replying with an auth/role error
 * so reverse proxies (Vite / Nginx) forward the 401/403 JSON instead of resetting the socket.
 */
function drainStreamBeforeError(req: Request, maxDrainBytes: number): Promise<void> {
  if (req.readableEnded || req.complete) return Promise.resolve();
  return new Promise((resolve) => {
    let drained = 0;
    const done = () => {
      req.off('data', onData);
      req.off('end', done);
      req.off('error', done);
      req.off('close', done);
      resolve();
    };
    const onData = (chunk: Buffer | string) => {
      drained += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
      if (drained > maxDrainBytes) done();
    };
    req.on('data', onData);
    req.once('end', done);
    req.once('error', done);
    req.once('close', done);
    req.resume();
  });
}

function drainOnGuardError(guard: RequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    guard(req, res, (err?: unknown) => {
      if (!err) {
        next();
        return;
      }
      void drainStreamBeforeError(req, MAX_AUTH_ERROR_DRAIN_BYTES).then(() => next(err));
    });
  };
}

export type FilmSubmissionAuthGuards = Pick<
  AccountsModule,
  'authenticate' | 'requireCsrf' | 'requireRole'
>;

export const noStore: RequestHandler = (_req: Request, res: Response, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

export const requireActiveDistributor: RequestHandler = (req: Request, _res: Response, next) => {
  if (!req.auth || req.auth.role !== 'DISTRIBUTOR' || req.auth.distributorStatus !== 'ACTIVE') {
    next(
      new FilmSubmissionError(
        403,
        'DISTRIBUTOR_NOT_ACTIVE',
        'Tài khoản Nhà phát hành cần được quản trị viên phê duyệt (Active) trước khi sử dụng chức năng này.',
      ),
    );
    return;
  }
  next();
};

/**
 * UC11 Submit Film Document routes (mounted under `/api/v1`):
 *   GET  /posters/:filename          -> serves uploaded movie poster (JPG/PNG)
 *   GET  /distributor/genres         -> 200 { items }
 *   GET  /distributor/movies         -> 200 { items }
 *   GET  /distributor/movies/:id     -> 200 { data }
 *   POST /distributor/posters        -> 201 { data: { posterUrl } }
 *   POST /distributor/movies         -> 201 { data }
 *   PUT  /distributor/movies/:id     -> 200 { data }
 */
export function createFilmSubmissionRouter(
  service: FilmSubmissionService,
  mw: FilmSubmissionAuthGuards,
): Router {
  const router = Router();
  const distributorRead = [
    noStore,
    mw.authenticate,
    mw.requireRole('DISTRIBUTOR'),
    requireActiveDistributor,
  ];
  const distributorWrite = [
    noStore,
    mw.authenticate,
    mw.requireCsrf,
    mw.requireRole('DISTRIBUTOR'),
    requireActiveDistributor,
  ];

  router.get('/posters/:filename', async (req, res, next) => {
    try {
      const fileName = String(req.params.filename ?? '');
      const poster = await service.readPoster(fileName);
      if (!poster) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Không tìm thấy poster.' } });
        return;
      }
      res.set({
        'Content-Type': poster.mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'public, max-age=86400, immutable',
      });
      res.send(poster.data);
    } catch (error) {
      next(error);
    }
  });

  router.get('/distributor/genres', ...distributorRead, async (req, res, next) => {
    try {
      const items = await service.listGenres(req.auth!);
      res.json({ items });
    } catch (error) {
      next(error);
    }
  });

  router.get('/distributor/movies', ...distributorRead, async (req, res, next) => {
    try {
      const items = await service.listOwnMovies(req.auth!);
      res.json({ items });
    } catch (error) {
      next(error);
    }
  });

  router.get('/distributor/movies/:id', ...distributorRead, async (req, res, next) => {
    try {
      const data = await service.getOwnMovie(req.auth!, req.params.id);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  // Session, CSRF, role and Active distributor status are checked BEFORE buffering up to 5 MB.
  // Wrap pre-raw guards with stream drain so proxies receive clean 401/403 on <= 5 MB uploads.
  router.post(
    '/distributor/posters',
    ...distributorWrite.map(drainOnGuardError),
    express.raw({ type: [...POSTER_MIME_TYPES], limit: POSTER_MAX_BYTES }),
    async (req, res, next) => {
      try {
        const data = await service.uploadPoster(req.auth!, req.body);
        res.status(201).json({ data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post('/distributor/movies', ...distributorWrite, async (req, res, next) => {
    try {
      const data = await service.createMovie(req.auth!, req.body);
      res.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.put('/distributor/movies/:id', ...distributorWrite, async (req, res, next) => {
    try {
      const data = await service.updateMovie(req.auth!, req.params.id, req.body);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export const filmSubmissionErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (
    error &&
    typeof error === 'object' &&
    'type' in error &&
    (error as { type?: unknown }).type === 'entity.too.large'
  ) {
    res.set('Cache-Control', 'no-store');
    res.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Ảnh poster vượt quá dung lượng tối đa 5 MB.',
      },
    });
    return;
  }

  if (error instanceof FilmSubmissionError) {
    res.set('Cache-Control', 'no-store');
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.fields && error.fields.length > 0 ? { fields: error.fields } : {}),
      },
    });
    return;
  }

  next(error);
};
