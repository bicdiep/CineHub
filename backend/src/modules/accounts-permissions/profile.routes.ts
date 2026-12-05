import express, { Router } from 'express';
import type { ErrorRequestHandler, Response, NextFunction } from 'express';
import type { createAccountsMiddleware } from './accounts.middleware.js';
import { accountsErrorHandler } from './accounts.routes.js';
import { AVATAR_MAX_BYTES, AVATAR_MIME_TYPES } from './avatar.image.js';
import type { ProfileService } from './profile.service.js';

type Middleware = ReturnType<typeof createAccountsMiddleware>;

/**
 * UC03 Manage Profile, mounted at `/api/v1/profile`. Every route needs a session and works for all
 * three roles; the role comes from the database through `authenticate`, never from the request.
 *
 *   GET    /          -> 200 { profile }
 *   PATCH  /          -> 200 { profile }       (fields depend on the role; see profile.types.ts)
 *   PUT    /avatar    -> 200 { avatarVersion } (raw image/jpeg or image/png body, up to 5 MB)
 *   DELETE /avatar    -> 204
 *   GET    /avatar    -> the caller's own image, or 404 AVATAR_NOT_FOUND
 *   GET    /avatar/:userId -> the avatar of any user, PUBLIC (no session), or 404 AVATAR_NOT_FOUND
 *   POST   /password  -> 204                   ({ currentPassword, newPassword, confirmPassword })
 */
export function createProfileRouter(service: ProfileService, mw: Middleware): Router {
  const router = Router();

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(express.json({ limit: '10kb' }));
  router.use(mw.originGuard);

  router.get('/', mw.authenticate, async (req, res, next) => {
    try {
      res.json({ profile: await service.getProfile(req.auth!) });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/', mw.authenticate, mw.requireCsrf, async (req, res, next) => {
    try {
      res.json({ profile: await service.updateProfile(req.auth!, req.body) });
    } catch (error) {
      next(error);
    }
  });

  /** Avatars are stored in the database; the URL carries `?v=<avatarVersion>`, which changes on upload. */
  async function sendAvatar(userId: string, res: Response, next: NextFunction) {
    try {
      const avatar = await service.readAvatar(userId);
      if (!avatar) return void res.status(404).json({ error: { code: 'AVATAR_NOT_FOUND' } });
      res.set({
        'Content-Type': avatar.mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        // Allowed to be shown on any page of the site and cached by shared caches as well.
        'Cross-Origin-Resource-Policy': 'same-site',
        'Cache-Control': 'public, max-age=3600',
      });
      res.send(avatar.data);
    } catch (error) {
      next(error);
    }
  }

  router.get('/avatar', mw.authenticate, (req, res, next) =>
    sendAvatar(req.auth!.userId, res, next),
  );

  // Deliberately without `authenticate`: any visitor can see any user's profile picture.
  router.get('/avatar/:userId', (req, res, next) =>
    sendAvatar(String(req.params.userId), res, next),
  );

  // Session and CSRF are checked before the body parser so an anonymous caller cannot make the
  // server buffer 5 MB.
  router.put(
    '/avatar',
    mw.authenticate,
    mw.requireCsrf,
    express.raw({ type: [...AVATAR_MIME_TYPES], limit: AVATAR_MAX_BYTES }),
    async (req, res, next) => {
      try {
        res.json(await service.setAvatar(req.auth!, req.body));
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete('/avatar', mw.authenticate, mw.requireCsrf, async (req, res, next) => {
    try {
      await service.removeAvatar(req.auth!);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post('/password', mw.authenticate, mw.requireCsrf, async (req, res, next) => {
    try {
      await service.changePassword(req.auth!, req.body);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.use(payloadTooLargeHandler);
  router.use(accountsErrorHandler);
  return router;
}

/** body-parser rejects an oversized body with `type: 'entity.too.large'`. */
const payloadTooLargeHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if ((error as { type?: string }).type === 'entity.too.large')
    return void res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE' } });
  next(error);
};
