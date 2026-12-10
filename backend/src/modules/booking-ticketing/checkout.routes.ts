import { Router } from 'express';
import type { ErrorRequestHandler, Request, Response } from 'express';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type { CheckoutService } from './checkout.service.js';
import { SeatHoldError } from './seat-hold.types.js';

type Guards = Pick<AccountsModule, 'authenticate' | 'requireRole' | 'requireCsrf'>;
interface Result {
  status: number;
  data: unknown;
  serverTime: string;
  replayed: boolean;
}

/** Business conflicts use the project error envelope so the web client reads error.code. */
function send(res: Response, result: Result): void {
  if (result.status >= 400) {
    res.status(result.status).json({ error: result.data });
    return;
  }
  res
    .status(result.status)
    .json({ ...(result.data as object), serverTime: result.serverTime, replayed: result.replayed });
}

export function createCheckoutRouter(service: CheckoutService, mw: Guards): Router {
  const router = Router();
  // Guards are attached per route: a router-level use() here would turn every unknown
  // /api/v1 path into 401 instead of letting it reach the app's 404 handler.
  const guard = [mw.authenticate, mw.requireRole('CUSTOMER'), mw.requireCsrf];
  const ctx = (req: Request) => ({ userId: req.auth!.userId, jti: req.auth!.jti });
  const noStore = (_req: Request, res: Response, next: () => void) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
  // Express 5 forwards rejections of async handlers to the error middleware.

  router.post('/payments', noStore, ...guard, async (req, res) => {
    send(res, await service.pay(ctx(req), req.body));
  });
  router.post('/payments/cancel', noStore, ...guard, async (req, res) => {
    send(res, await service.cancel(ctx(req), req.body));
  });
  router.get('/holds/:holdId/payment-summary', noStore, ...guard, async (req, res) => {
    res.json(await service.paymentSummary(ctx(req), String(req.params.holdId)));
  });
  // Must stay before '/bookings/:bookingId' so "me" is not read as a booking id.
  router.get('/bookings/me', noStore, ...guard, async (req, res) => {
    res.json({ bookings: await service.myBookings(ctx(req)) });
  });
  router.get('/bookings/:bookingId', noStore, ...guard, async (req, res) => {
    res.json(await service.booking(ctx(req), String(req.params.bookingId)));
  });
  // UC10: cancels the WHOLE booking. 409 BOOKING_ALREADY_CANCELLED / SHOWTIME_PASSED (A2) or
  // CANCELLATION_WINDOW_CLOSED (A1); 404 BOOKING_NOT_FOUND for anyone else's booking.
  router.post('/bookings/:bookingId/cancel', noStore, ...guard, async (req, res) => {
    send(res, await service.cancelBooking(ctx(req), String(req.params.bookingId), req.body));
  });
  return router;
}

/** Maps booking-ticketing errors; anything else falls through to the app's 500 handler. */
export const checkoutErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof SeatHoldError)
    return void res.status(error.status).json({ error: { code: error.code } });
  next(error);
};
