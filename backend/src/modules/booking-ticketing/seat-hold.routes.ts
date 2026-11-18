import { Router, type RequestHandler } from 'express';
import { readCookie, SESSION_COOKIE } from '../accounts-permissions/accounts.middleware.js';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import { AccountsError } from '../accounts-permissions/accounts.types.js';
import type { SeatHoldController } from './seat-hold.controller.js';

export type SeatHoldAuth = Pick<
  AccountsModule,
  'service' | 'originGuard' | 'authenticate' | 'requireCsrf' | 'requireRole'
>;

export function createSeatHoldRouter(controller: SeatHoldController, auth: SeatHoldAuth): Router {
  const router = Router();

  /** Scoped per-route so mounting on `/api/v1` never leaks `no-store` to unrelated routes. */
  const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };

  /**
   * Verifies `cinehub_session` cookie via `accounts-permissions` when present on public read routes.
   * Invalid/expired cookies degrade safely to guest (`req.auth = undefined`); DB failures still surface as 500.
   */
  const optionalAuthenticate: RequestHandler = async (req, _res, next) => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (!token) {
      next();
      return;
    }
    try {
      req.auth = await auth.service.authenticate(token);
      next();
    } catch (error) {
      if (error instanceof AccountsError && error.status === 401) {
        next();
        return;
      }
      next(error);
    }
  };

  // Create atomic hold for 1-8 seats (verified CUSTOMER session cookie + CSRF + Origin)
  router.post(
    '/showtimes/:showtimeId/holds',
    noStore,
    auth.originGuard,
    auth.authenticate,
    auth.requireCsrf,
    auth.requireRole('CUSTOMER'),
    controller.createHold,
  );

  // Query real-time status and remaining countdown (verified CUSTOMER session cookie)
  router.get(
    '/holds/:holdId',
    noStore,
    auth.authenticate,
    auth.requireRole('CUSTOMER'),
    controller.getHold,
  );

  // Early release hold (verified CUSTOMER session cookie + CSRF + Origin)
  router.delete(
    '/holds/:holdId',
    noStore,
    auth.originGuard,
    auth.authenticate,
    auth.requireCsrf,
    auth.requireRole('CUSTOMER'),
    controller.releaseHold,
  );
  router.post(
    '/holds/:holdId/release',
    noStore,
    auth.originGuard,
    auth.authenticate,
    auth.requireCsrf,
    auth.requireRole('CUSTOMER'),
    controller.releaseHold,
  );

  // Public seat map availability (optional verified customer session for `heldByMe`)
  router.get(
    '/showtimes/:showtimeId/seat-map',
    noStore,
    optionalAuthenticate,
    controller.getSeatMap,
  );
  router.get('/showtimes/:showtimeId/seats', noStore, optionalAuthenticate, controller.getSeatMap);

  return router;
}
