import { Router, type ErrorRequestHandler, type RequestHandler } from 'express';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type { AISummaryService } from './ai.service.js';
import { AIAssistantError } from './ai.types.js';

export type AIAuthGuards = Pick<AccountsModule, 'authenticate' | 'requireRole'>;

function readMovieIdParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

export function createAIRouter(summaryService: AISummaryService, auth: AIAuthGuards): Router {
  const router = Router();

  const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };

  // Guards are attached per route so mounting on /api/v1 never steals unrelated 404 routes.
  router.get(
    '/ai/movies/:id/summary',
    noStore,
    auth.authenticate,
    auth.requireRole('CUSTOMER'),
    async (req, res, next) => {
      try {
        const movieId = readMovieIdParam(req.params.id);
        const data = await summaryService.getMovieSummary(movieId, req.auth!.userId);
        res.json({ data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.use(aiErrorHandler);
  return router;
}

export const aiErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof AIAssistantError) {
    res.set('Cache-Control', 'no-store');
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
      },
    });
    return;
  }
  next(error);
};
