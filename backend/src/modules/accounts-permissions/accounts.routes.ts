import express, { Router } from 'express';
import type { ErrorRequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import type { createAccountsMiddleware } from './accounts.middleware.js';
import { SESSION_COOKIE } from './accounts.middleware.js';
import type { AccountsService } from './accounts.service.js';
import { AccountsError } from './accounts.types.js';

type Middleware = ReturnType<typeof createAccountsMiddleware>;

export interface RouterOptions {
  secureCookies: boolean;
  sessionTtlSeconds: number;
}

export function createAccountsRouter(
  service: AccountsService,
  mw: Middleware,
  options: RouterOptions,
): Router {
  const router = Router();
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: options.secureCookies,
    path: '/',
  } as const;

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(express.json({ limit: '10kb' }));
  router.use(mw.originGuard);

  router.post('/register/customer', async (req, res, next) => {
    try {
      res.status(201).json({ user: await service.registerCustomer(req.body) });
    } catch (error) {
      next(error);
    }
  });

  router.post('/register/distributor', async (req, res, next) => {
    try {
      res.status(201).json(await service.registerDistributor(req.body));
    } catch (error) {
      next(error);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const result = await service.login(req.body);
      res.cookie(SESSION_COOKIE, result.token, {
        ...cookieOptions,
        // Cookie lifetime follows the session row (24 h, or 30 days with Remember Me).
        maxAge: result.expiresAt.getTime() - Date.now(),
      });
      res.json({
        user: result.user,
        csrfToken: result.csrfToken,
        expiresAt: result.expiresAt.toISOString(),
        distributorStatus: result.distributorStatus,
        distributorRejectionReason: result.distributorRejectionReason,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/logout', mw.authenticate, mw.requireCsrf, async (req, res, next) => {
    try {
      await service.logout(req.auth!.jti);
      res.clearCookie(SESSION_COOKIE, cookieOptions);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.get('/me', mw.authenticate, async (req, res, next) => {
    try {
      const auth = req.auth!;
      res.json({
        userId: auth.userId,
        role: auth.role,
        distributorStatus: auth.distributorStatus,
        distributorRejectionReason: auth.distributorRejectionReason ?? null,
        csrfToken: service.csrfTokenFor(auth.jti),
      });
    } catch (error) {
      next(error);
    }
  });

  router.use(accountsErrorHandler);
  return router;
}

/** Translates Accounts/validation errors. Anything else falls through to the app's handler. */
export const accountsErrorHandler: ErrorRequestHandler = (error, _req, res: Response, next) => {
  if (error instanceof AccountsError)
    return void res.status(error.status).json({ error: { code: error.code } });
  if (error instanceof ZodError)
    return void res.status(400).json({
      error: {
        code: 'VALIDATION_FAILED',
        // Field paths only: never echo submitted values (they may contain passwords).
        fields: [...new Set(error.issues.map((i) => i.path.join('.') || '(body)'))],
      },
    });
  if ((error as { type?: string }).type === 'entity.parse.failed')
    return void res.status(400).json({ error: { code: 'MALFORMED_JSON' } });
  next(error);
};
