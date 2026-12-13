import { Router } from 'express';
import type { ErrorRequestHandler } from 'express';
import type { CatalogService } from './catalog.service.js';
import { CatalogError } from './catalog.types.js';

/**
 * Public, read-only catalog API (UC04, UC06). Login is not required to browse movies or view
 * showtimes (UC04 and UC06 preconditions).
 *
 *   GET /movies?group=NOW_SHOWING|COMING_SOON&page=1&pageSize=12
 *   GET /movies/search?q=&genre=<id>[,<id>...]&status=NOW_SHOWING|COMING_SOON&date=YYYY-MM-DD (UC05)
 *   GET /movies/genres
 *   GET /movies/:id
 *   GET /movies/:id/showtimes
 */
export function createCatalogRouter(service: CatalogService): Router {
  const router = Router();

  router.get('/movies', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'public, max-age=60');
      res.json(await service.listMovies(req.query));
    } catch (error) {
      next(error);
    }
  });

  // Registered before "/movies/:id" so "search" and "genres" are not read as ids.
  router.get('/movies/search', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'public, max-age=30');
      res.json(await service.searchMovies(req.query));
    } catch (error) {
      next(error);
    }
  });

  router.get('/movies/genres', async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ data: await service.listGenres() });
    } catch (error) {
      next(error);
    }
  });

  router.get('/movies/:id', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ data: await service.getMovie(req.params.id) });
    } catch (error) {
      next(error);
    }
  });

  router.get('/movies/:id/showtimes', async (req, res, next) => {
    try {
      // Seat availability changes with every hold, so this response is never cached.
      res.set('Cache-Control', 'no-store');
      res.json({ data: await service.listShowtimes(req.params.id) });
    } catch (error) {
      next(error);
    }
  });

  router.use(catalogErrorHandler);
  return router;
}

export const catalogErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof CatalogError) {
    res.set('Cache-Control', 'no-store');
    return void res.status(error.status).json({ error: { code: error.code } });
  }
  next(error);
};
