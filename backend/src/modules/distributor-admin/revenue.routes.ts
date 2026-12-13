import { Router } from 'express';
import type { ErrorRequestHandler } from 'express';
import type { IBookingSalesRead } from '../booking-ticketing/booking-sales.read.js';
import { noStore, requireActiveDistributor } from './film-submission.routes.js';
import type { FilmSubmissionAuthGuards } from './film-submission.routes.js';
import { parseRevenueQuery, RevenueError } from './revenue.types.js';

export type RevenueAuthGuards = Pick<FilmSubmissionAuthGuards, 'authenticate' | 'requireRole'>;

const revenueErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (!(error instanceof RevenueError)) {
    next(error);
    return;
  }
  res.status(error.status).json({
    error: { code: error.code, message: error.message, fields: error.fields },
  });
};

/**
 * UC14 View Film Revenue (mounted under `/api/v1`):
 *   GET /distributor/revenue?from=&to=&movieId=&showtimeId=  -> 200 { data }
 *
 * The distributor is always the signed-in account, never a request parameter.
 */
export function createRevenueRouter(
  sales: Pick<IBookingSalesRead, 'getOwnedRevenue'>,
  mw: RevenueAuthGuards,
): Router {
  const router = Router();

  router.get(
    '/distributor/revenue',
    noStore,
    mw.authenticate,
    mw.requireRole('DISTRIBUTOR'),
    requireActiveDistributor,
    async (req, res, next) => {
      try {
        const criteria = parseRevenueQuery(req.query);
        const summary = await sales.getOwnedRevenue(req.auth!.userId, criteria);
        res.json({ data: { ...criteria, ...summary } });
      } catch (error) {
        next(error);
      }
    },
  );

  router.use(revenueErrorHandler);
  return router;
}
