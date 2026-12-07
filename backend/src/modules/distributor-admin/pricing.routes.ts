import type { ErrorRequestHandler, RequestHandler } from 'express';
import { Router } from 'express';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type { PricingController } from './pricing.controller.js';
import { PricingError } from './pricing.types.js';

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

export function createPricingRouter(
  controller: PricingController,
  accounts: Pick<AccountsModule, 'authenticate' | 'requireRole' | 'requireCsrf'>,
): Router {
  const router = Router();
  const adminGuard = [noStore, accounts.authenticate, accounts.requireRole('ADMIN')];
  const adminWriteGuard = [...adminGuard, accounts.requireCsrf];

  router.get('/admin/pricing', ...adminGuard, controller.getOverview);
  router.get('/admin/pricing/history', ...adminGuard, controller.listHistory);
  router.put('/admin/pricing/:seatType', ...adminWriteGuard, controller.updateSeatTypePrice);
  router.put('/admin/pricing', ...adminWriteGuard, controller.updatePrices);

  return router;
}

export const pricingErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof PricingError) {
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
