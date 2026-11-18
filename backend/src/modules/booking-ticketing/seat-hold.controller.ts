import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import {
  SeatHoldError,
  type BusinessConflict,
  type CustomerSession,
  type HoldView,
  type ReleaseView,
} from './seat-hold.types.js';
import type { SeatHoldingService } from './seat-hold.service.js';

const getParam = (val: string | string[] | undefined): string =>
  Array.isArray(val) ? val[0] : (val ?? '');

/**
 * Extracts verified customer identity exclusively from `req.auth` populated by
 * `accounts-permissions` middleware. Never trusts spoofable headers, body fields, or unverified JWTs.
 */
export function requireCustomerSession(req: Request): CustomerSession {
  if (!req.auth) {
    throw new SeatHoldError(401, 'SESSION_INVALID');
  }
  if (req.auth.role !== 'CUSTOMER') {
    throw new SeatHoldError(403, 'CUSTOMER_REQUIRED');
  }
  return { userId: req.auth.userId, jti: req.auth.jti };
}

/**
 * Extracts verified customer identity if present on public read endpoints (such as seat map).
 * Non-customer authenticated users (Admin/Distributor) or guests receive `null` (`heldByMe: false`).
 */
export function optionalCustomerSession(req: Request): CustomerSession | null {
  if (!req.auth || req.auth.role !== 'CUSTOMER') {
    return null;
  }
  return { userId: req.auth.userId, jti: req.auth.jti };
}

export function getSeatHoldErrorMessage(code: string): string {
  switch (code) {
    case 'SESSION_INVALID':
      return 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.';
    case 'CUSTOMER_REQUIRED':
    case 'FORBIDDEN':
      return 'Chức năng chỉ dành cho khách hàng.';
    case 'CSRF_INVALID':
      return 'Mã bảo vệ CSRF không hợp lệ hoặc bị thiếu.';
    case 'ORIGIN_NOT_ALLOWED':
      return 'Nguồn gửi yêu cầu (Origin) không được phép.';
    case 'SHOWTIME_NOT_FOUND':
      return 'Không tìm thấy suất chiếu.';
    case 'SHOWTIME_UNAVAILABLE':
      return 'Suất chiếu không khả dụng hoặc đã bắt đầu.';
    case 'INVALID_SEATS':
      return 'Ghế chọn không hợp lệ, bị khóa hoặc thuộc phòng chiếu khác.';
    case 'SEAT_CONFLICT':
      return 'Một hoặc nhiều ghế đã được giữ hoặc đã bán.';
    case 'SEAT_INVENTORY_MISMATCH':
      return 'Dữ liệu ghế trong giỏ hàng không khớp với trạng thái kho hiện tại.';
    case 'HOLD_NOT_ACTIVE':
      return 'Lượt giữ ghế không ở trạng thái sẵn sàng thanh toán.';
    case 'HOLD_NOT_FOUND':
      return 'Không tìm thấy thông tin giữ ghế.';
    case 'HOLD_EXPIRED':
      return 'Lượt giữ ghế đã hết hạn.';
    case 'SEAT_CONVERSION_FAILED':
      return 'Không thể chuyển trạng thái ghế sang đã bán.';
    case 'PRICE_UNAVAILABLE':
      return 'Không tìm thấy giá vé áp dụng cho loại ghế này.';
    case 'IDEMPOTENCY_KEY_REUSED':
      return 'Idempotency key đã được sử dụng với payload khác.';
    case 'REQUEST_PENDING':
      return 'Yêu cầu đang được xử lý. Vui lòng thử lại sau.';
    default:
      return 'Yêu cầu không thể hoàn thành.';
  }
}

function handleControllerError(error: unknown, res: Response, next: (err: unknown) => void): void {
  if (error instanceof SeatHoldError) {
    res.status(error.status).json({
      error: {
        code: error.code,
        message: getSeatHoldErrorMessage(error.code),
      },
    });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'INVALID_INPUT',
        message: 'Dữ liệu không hợp lệ.',
        fields: [...new Set(error.issues.map((i) => i.path.join('.') || '(body)'))],
        details: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }
  next(error);
}

function sendBusinessConflict(res: Response, status: number, conflict: BusinessConflict): void {
  res.status(status).json({
    error: {
      code: conflict.code,
      message: conflict.message || getSeatHoldErrorMessage(conflict.code),
      ...(conflict.unavailableSeatIds ? { unavailableSeatIds: conflict.unavailableSeatIds } : {}),
    },
  });
}

export class SeatHoldController {
  constructor(private readonly service: SeatHoldingService) {}

  /**
   * POST /api/v1/showtimes/:showtimeId/holds (alias: /api/showtimes/:showtimeId/holds)
   * Create an atomic hold for 1 to 8 seats with 10-minute hold lock.
   */
  createHold: RequestHandler = async (req, res, next) => {
    try {
      const ctx = requireCustomerSession(req);
      const showtimeId = getParam(req.params.showtimeId);
      const idempotencyKey =
        (req.body && typeof req.body === 'object' && 'idempotencyKey' in req.body
          ? (req.body as { idempotencyKey?: unknown }).idempotencyKey
          : undefined) ??
        req.get('Idempotency-Key') ??
        randomUUID();

      const outcome = await this.service.createHold(ctx, {
        showtimeId,
        seatIds: req.body?.seatIds,
        idempotencyKey,
      });

      res.set('Idempotent-Replay', String(outcome.replayed));
      if (
        outcome.status >= 400 &&
        typeof outcome.data === 'object' &&
        outcome.data !== null &&
        'code' in outcome.data
      ) {
        sendBusinessConflict(res, outcome.status, outcome.data as BusinessConflict);
        return;
      }

      const hold = outcome.data as HoldView;
      const remainingSeconds = Math.max(
        0,
        Math.floor((Date.parse(hold.expiresAt) - Date.parse(outcome.serverTime)) / 1000),
      );
      res.status(outcome.status).json({
        ...hold,
        serverTime: outcome.serverTime,
        remainingSeconds,
      });
    } catch (error) {
      handleControllerError(error, res, next);
    }
  };

  /**
   * GET /api/v1/holds/:holdId (alias: /api/holds/:holdId)
   * Query real-time status and remaining countdown seconds.
   */
  getHold: RequestHandler = async (req, res, next) => {
    try {
      const ctx = requireCustomerSession(req);
      const holdId = getParam(req.params.holdId);
      const data = await this.service.getHoldStatus(ctx, holdId);
      res.status(200).json(data);
    } catch (error) {
      handleControllerError(error, res, next);
    }
  };

  /**
   * DELETE /api/v1/holds/:holdId (alias: POST /api/v1/holds/:holdId/release)
   * Early release of seats held by customer (cancel / navigate back).
   */
  releaseHold: RequestHandler = async (req, res, next) => {
    try {
      const ctx = requireCustomerSession(req);
      const holdId = getParam(req.params.holdId);
      const idempotencyKey =
        (req.body && typeof req.body === 'object' && 'idempotencyKey' in req.body
          ? (req.body as { idempotencyKey?: unknown }).idempotencyKey
          : undefined) ??
        req.get('Idempotency-Key') ??
        randomUUID();

      const outcome = await this.service.releaseHold(ctx, {
        holdId,
        idempotencyKey,
      });

      res.set('Idempotent-Replay', String(outcome.replayed));
      if (
        outcome.status >= 400 &&
        typeof outcome.data === 'object' &&
        outcome.data !== null &&
        'code' in outcome.data
      ) {
        sendBusinessConflict(res, outcome.status, outcome.data as BusinessConflict);
        return;
      }

      const released = outcome.data as ReleaseView;
      res.status(outcome.status).json({
        ...released,
        status: released.status ?? 'RELEASED',
        serverTime: outcome.serverTime,
      });
    } catch (error) {
      handleControllerError(error, res, next);
    }
  };

  /**
   * GET /api/v1/showtimes/:showtimeId/seat-map (alias: /seats)
   * Seat availability with effective states (AVAILABLE, HELD, SOLD, BLOCKED, UNAVAILABLE).
   */
  getSeatMap: RequestHandler = async (req, res, next) => {
    try {
      const ctx = optionalCustomerSession(req);
      const showtimeId = getParam(req.params.showtimeId);
      const data = await this.service.getSeatMap(ctx, showtimeId);
      res.status(200).json(data);
    } catch (error) {
      handleControllerError(error, res, next);
    }
  };
}
