import { Router } from 'express';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type { DistributorAdminService } from './distributor-admin.service.js';
import { DistributorAdminError } from './distributor-admin.types.js';

export type AdminAuthGuards = Pick<AccountsModule, 'authenticate' | 'requireCsrf' | 'requireRole'>;

const noStore: RequestHandler = (_req: Request, res: Response, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

function paramId(req: Request): unknown {
  return req.params.id;
}

export function createDistributorAdminRouter(
  service: DistributorAdminService,
  mw: AdminAuthGuards,
): Router {
  const router = Router();
  // Guards are attached per route so unknown /api/v1 paths still reach the app's 404 handler.
  const adminRead = [noStore, mw.authenticate, mw.requireRole('ADMIN')];
  const adminWrite = [noStore, mw.authenticate, mw.requireCsrf, mw.requireRole('ADMIN')];

  router.get('/admin/distributors', ...adminRead, async (req, res) => {
    res.json(await service.listDistributors(req.query));
  });

  router.get('/admin/distributors/:id', ...adminRead, async (req, res) => {
    res.json({ data: await service.getDistributor(paramId(req)) });
  });

  router.patch('/admin/distributors/:id/review', ...adminWrite, async (req, res) => {
    res.json({ data: await service.reviewDistributor(req.auth!.userId, paramId(req), req.body) });
  });

  router.get('/admin/movies', ...adminRead, async (req, res) => {
    res.json(await service.listMovies(req.query));
  });

  router.get('/admin/movies/:id', ...adminRead, async (req, res) => {
    res.json({ data: await service.getMovie(paramId(req)) });
  });

  router.patch('/admin/movies/:id/review', ...adminWrite, async (req, res) => {
    res.json({ data: await service.reviewMovie(req.auth!.userId, paramId(req), req.body) });
  });

  return router;
}

export const distributorAdminErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof DistributorAdminError) {
    res.set('Cache-Control', 'no-store');
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  next(error);
};
