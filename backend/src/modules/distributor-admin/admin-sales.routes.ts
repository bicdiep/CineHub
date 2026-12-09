import { Router } from 'express';
import type { ErrorRequestHandler } from 'express';
import type { IBookingSalesRead } from '../booking-ticketing/booking-sales.read.js';
import {
  AdminSalesError,
  parseAdminSalesQuery,
  parseAdminTicketsQuery,
  parseTicketIdParam,
} from './admin-sales.types.js';
import { noStore } from './film-submission.routes.js';
import type { RevenueAuthGuards } from './revenue.routes.js';

export const adminSalesErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (!(error instanceof AdminSalesError)) {
    next(error);
    return;
  }
  res.status(error.status).json({
    error: { code: error.code, message: error.message, fields: error.fields },
  });
};

/**
 * UC21 Cinema Sales & UC25 Admin Ticket Audit (mounted under `/api/v1`):
 *   GET /admin/reports/sales?period=&from=&to=&movieId=&roomId=&showtimeId= -> 200 { data }
 *   GET /admin/tickets?keyword=&status=&movieId=&roomId=&showtimeId=&from=&to=&page=&size= -> 200 { data }
 *   GET /admin/tickets/:ticketId -> 200 { data }
 *
 * Strictly read-only: UC25 never exposes ticket cancellation or refund mutations.
 */
export function createAdminSalesRouter(
  sales: Pick<IBookingSalesRead, 'getCinemaSales' | 'listAdminTickets' | 'getAdminTicketById'>,
  mw: RevenueAuthGuards,
): Router {
  const router = Router();

  router.get(
    '/admin/reports/sales',
    noStore,
    mw.authenticate,
    mw.requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const criteria = parseAdminSalesQuery(req.query);
        const summary = await sales.getCinemaSales(criteria);
        res.json({ data: { ...criteria, ...summary } });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/admin/tickets',
    noStore,
    mw.authenticate,
    mw.requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const criteria = parseAdminTicketsQuery(req.query);
        const page = await sales.listAdminTickets(criteria);
        res.json({ data: page });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/admin/tickets/:ticketId',
    noStore,
    mw.authenticate,
    mw.requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const ticketId = parseTicketIdParam(req.params.ticketId);
        const detail = await sales.getAdminTicketById(ticketId);
        if (!detail) {
          throw new AdminSalesError(404, 'TICKET_NOT_FOUND', 'Không tìm thấy vé đã bán.', [
            'ticketId',
          ]);
        }
        res.json({ data: detail });
      } catch (error) {
        next(error);
      }
    },
  );

  router.use(adminSalesErrorHandler);
  return router;
}
