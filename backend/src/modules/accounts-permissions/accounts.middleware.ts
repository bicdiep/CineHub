import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AccountsService } from './accounts.service.js';
import { AccountsError } from './accounts.types.js';
import type { AuthContext, UserRole } from './accounts.types.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by `authenticate`. Never build this from a body, header or query value. */
    auth?: AuthContext;
  }
}

export const SESSION_COOKIE = 'cinehub_session';
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Minimal Cookie header parser, so Accounts needs no cookie-parser dependency. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function createAccountsMiddleware(service: AccountsService, allowedOrigins: string[]) {
  /** Mount globally (not only on /auth) so every state-changing route is covered. */
  const originGuard: RequestHandler = (req, _res, next) => {
    if (UNSAFE_METHODS.has(req.method)) {
      const origin = req.headers.origin;
      if (!origin || !allowedOrigins.includes(origin))
        return next(new AccountsError(403, 'ORIGIN_NOT_ALLOWED'));
    }
    next();
  };

  const authenticate: RequestHandler = async (req, _res, next) => {
    try {
      const token = readCookie(req.headers.cookie, SESSION_COOKIE);
      if (!token) throw new AccountsError(401, 'SESSION_INVALID');
      req.auth = await service.authenticate(token);
      next();
    } catch (error) {
      next(error);
    }
  };

  /** Must run after `authenticate`. Applies to unsafe methods only. */
  const requireCsrf: RequestHandler = (req, _res, next) => {
    if (UNSAFE_METHODS.has(req.method)) {
      if (!req.auth || !service.isValidCsrf(req.auth.jti, req.headers['x-csrf-token']))
        return next(new AccountsError(403, 'CSRF_INVALID'));
    }
    next();
  };

  /** Server-side role check. Must run after `authenticate`. */
  const requireRole =
    (...roles: UserRole[]): RequestHandler =>
    (req: Request, _res: Response, next: NextFunction) =>
      req.auth && roles.includes(req.auth.role)
        ? next()
        : next(new AccountsError(req.auth ? 403 : 401, req.auth ? 'FORBIDDEN' : 'SESSION_INVALID'));

  return { originGuard, authenticate, requireCsrf, requireRole };
}
