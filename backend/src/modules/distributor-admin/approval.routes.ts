import { Router } from 'express';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type { ApprovalController } from './approval.controller.js';
import { ApprovalError } from './approval.types.js';

export type ApprovalAuthGuards = Pick<
  AccountsModule,
  'authenticate' | 'requireCsrf' | 'requireRole'
>;

const noStore: RequestHandler = (_req: Request, res: Response, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

export function createApprovalRouter(
  controller: ApprovalController,
  mw: ApprovalAuthGuards,
): Router {
  const router = Router();
  // Guards are attached per route so unknown /api/v1 paths still reach the app's 404 handler.
  const adminRead = [noStore, mw.authenticate, mw.requireRole('ADMIN')];
  const adminWrite = [noStore, mw.authenticate, mw.requireCsrf, mw.requireRole('ADMIN')];

  router.get('/admin/distributors', ...adminRead, controller.listDistributors);
  router.get('/admin/distributors/:id', ...adminRead, controller.getDistributor);
  router.patch('/admin/distributors/:id/review', ...adminWrite, controller.reviewDistributor);

  router.get('/admin/movies', ...adminRead, controller.listMovies);
  router.get('/admin/movies/:id', ...adminRead, controller.getMovie);
  router.patch('/admin/movies/:id/review', ...adminWrite, controller.reviewMovie);

  router.get('/admin/showtime-requests', ...adminRead, controller.listShowtimeRequests);
  router.get('/admin/showtime-requests/:id', ...adminRead, controller.getShowtimeRequest);
  router.get(
    '/admin/showtime-requests/:id/handoff',
    ...adminRead,
    controller.handoffAcceptedRequest,
  );
  router.patch(
    '/admin/showtime-requests/:id/review',
    ...adminWrite,
    controller.reviewShowtimeRequest,
  );

  return router;
}

export const approvalErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof ApprovalError) {
    res.set('Cache-Control', 'no-store');
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  next(error);
};
