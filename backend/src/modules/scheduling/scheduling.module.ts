import { Router } from 'express';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Pool } from 'pg';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import { SchedulingService } from './scheduling.service.js';
import {
  batchSchema,
  cancelShowtimeSchema,
  databaseId,
  draftSchema,
  editShowtimeSchema,
  parse,
  SchedulingError,
} from './scheduling.types.js';
import { z } from 'zod';

export function createSchedulingRouter(
  service: SchedulingService,
  accounts: Pick<AccountsModule, 'authenticate' | 'requireRole' | 'requireCsrf'>,
) {
  const router = Router();
  const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
  const guard = [noStore, accounts.authenticate, accounts.requireRole('ADMIN')];
  router.get('/admin/showtimes', ...guard, async (req, res, next) => {
    try {
      res.json({ data: await service.getOverview(req.query) });
    } catch (error) {
      next(error);
    }
  });
  router.get('/admin/showtimes/:id', ...guard, async (req, res, next) => {
    try {
      res.json({
        data: await service.getShowtime(parse(databaseId, String(req.params.id)), {
          userId: req.auth!.userId,
        }),
      });
    } catch (error) {
      next(error);
    }
  });
  router.patch('/admin/showtimes/:id', ...guard, accounts.requireCsrf, async (req, res, next) => {
    try {
      res.json({
        data: await service.editShowtime(
          parse(databaseId, String(req.params.id)),
          parse(editShowtimeSchema, req.body),
          {
            userId: req.auth!.userId,
          },
        ),
      });
    } catch (error) {
      next(error);
    }
  });
  router.post(
    '/admin/showtimes/:id/cancel',
    ...guard,
    accounts.requireCsrf,
    async (req, res, next) => {
      try {
        res.json({
          data: await service.cancelShowtime(
            parse(databaseId, String(req.params.id)),
            parse(cancelShowtimeSchema, req.body),
            {
              userId: req.auth!.userId,
            },
          ),
        });
      } catch (error) {
        next(error);
      }
    },
  );
  router.get('/admin/scheduling/requests/:id', ...guard, async (req, res, next) => {
    try {
      res.json({
        data: await service.handoffAcceptedRequest(String(req.params.id), {
          userId: req.auth!.userId,
        }),
      });
    } catch (error) {
      next(error);
    }
  });
  router.post('/admin/showtimes/check', ...guard, accounts.requireCsrf, async (req, res, next) => {
    try {
      const body = parse(
        z.object({ candidate: draftSchema, excludedId: z.string().nullable().optional() }).strict(),
        req.body,
      );
      res.json({
        data: await service.checkRoomConflict(body.candidate, body.excludedId ?? null, {
          userId: req.auth!.userId,
        }),
      });
    } catch (error) {
      next(error);
    }
  });
  router.post('/admin/showtimes', ...guard, accounts.requireCsrf, async (req, res, next) => {
    try {
      const body = parse(batchSchema, req.body);
      const data = await service.createShowtimeBatch(body.drafts, { userId: req.auth!.userId });
      // Domain REJECTED has no partial showtimes. Per-candidate conflict details remain visible.
      res.status(data.status === 'CREATED' ? 201 : 409).json(
        data.status === 'CREATED'
          ? { data }
          : {
              data,
              error: {
                code: 'SCHEDULE_REJECTED',
                message: 'Chưa lưu suất nào. Vui lòng sửa các suất không hợp lệ.',
                result: data,
              },
            },
      );
    } catch (error) {
      next(error);
    }
  });
  return router;
}

export const schedulingErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof SchedulingError) {
    res.set('Cache-Control', 'no-store');
    res
      .status(error.status)
      .json({ error: { code: error.code, message: error.message, ...error.details } });
    return;
  }
  next(error);
};

export function createSchedulingModule(deps: {
  pool: Pool;
  accounts: Pick<AccountsModule, 'authenticate' | 'requireRole' | 'requireCsrf'>;
}) {
  const service = new SchedulingService(deps.pool);
  return {
    service,
    router: createSchedulingRouter(service, deps.accounts),
    errorHandler: schedulingErrorHandler,
  };
}
