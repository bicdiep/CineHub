import { Router } from 'express';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type { ShowtimeRequestService } from './showtime-request.service.js';
import { ShowtimeRequestError } from './showtime-request.types.js';

export type ShowtimeRequestAuthGuards = Pick<
  AccountsModule,
  'authenticate' | 'requireCsrf' | 'requireRole'
>;

const noStore: RequestHandler = (_req: Request, res: Response, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

const requireActiveDistributor: RequestHandler = (req: Request, _res: Response, next) => {
  if (!req.auth || req.auth.role !== 'DISTRIBUTOR' || req.auth.distributorStatus !== 'ACTIVE') {
    next(
      new ShowtimeRequestError(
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
 * UC12 & UC13 Distributor Showtime Request routes (mounted under `/api/v1`):
 *   GET  /distributor/showtime-requests -> 200 { items }
 *   POST /distributor/showtime-requests -> 201 { data: { requestId, status, request } }
 *   GET  /distributor/submissions       -> 200 { data, items }
 */
export function createShowtimeRequestRouter(
  service: ShowtimeRequestService,
  mw: ShowtimeRequestAuthGuards,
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

  router.get('/distributor/showtime-requests', ...distributorRead, async (req, res, next) => {
    try {
      const pageResult = await service.listOwnShowtimeRequests(req.auth!, req.query);
      res.json(pageResult);
    } catch (error) {
      next(error);
    }
  });

  router.post('/distributor/showtime-requests', ...distributorWrite, async (req, res, next) => {
    try {
      const data = await service.createShowtimeRequest(req.auth!, req.body);
      res.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.get('/distributor/submissions', ...distributorRead, async (req, res, next) => {
    try {
      const items = await service.listOwnSubmissions(req.auth!, req.query.type);
      res.json({ data: items, items });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export const showtimeRequestErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof ShowtimeRequestError) {
    res.set('Cache-Control', 'no-store');
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.fields ? { fields: error.fields } : {}),
      },
    });
    return;
  }
  next(error);
};
