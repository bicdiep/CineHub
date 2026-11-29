import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { Router } from 'express';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type { RoomAdminService } from './room-admin.service.js';
import { RoomAdminError } from './room-admin.types.js';

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

export function createRoomAdminRouter(
  service: RoomAdminService,
  accounts: Pick<AccountsModule, 'authenticate' | 'requireRole' | 'requireCsrf'>,
): Router {
  const router = Router();
  const adminGuard = [noStore, accounts.authenticate, accounts.requireRole('ADMIN')];
  const adminWriteGuard = [...adminGuard, accounts.requireCsrf];

  router.get('/admin/rooms', ...adminGuard, async (req: Request, res: Response, next) => {
    try {
      const data = await service.listRooms(req.query as Record<string, unknown>);
      res.status(200).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.get('/admin/rooms/:id', ...adminGuard, async (req: Request, res: Response, next) => {
    try {
      const data = await service.getRoomDetail(req.params.id);
      res.status(200).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.post('/admin/rooms', ...adminWriteGuard, async (req: Request, res: Response, next) => {
    try {
      const data = await service.createRoom({ userId: req.auth!.userId }, req.body);
      res.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.put('/admin/rooms/:id', ...adminWriteGuard, async (req: Request, res: Response, next) => {
    try {
      const data = await service.updateRoom({ userId: req.auth!.userId }, req.params.id, req.body);
      res.status(200).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    '/admin/rooms/:id/deactivate',
    ...adminWriteGuard,
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.deactivateRoom({ userId: req.auth!.userId }, req.params.id);
        res.status(200).json({ data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/admin/rooms/:id/activate',
    ...adminWriteGuard,
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.activateRoom({ userId: req.auth!.userId }, req.params.id);
        res.status(200).json({ data });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export const roomAdminErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof RoomAdminError) {
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.fields.length ? { fields: error.fields } : {}),
        ...error.details,
      },
    });
    return;
  }
  next(error);
};
