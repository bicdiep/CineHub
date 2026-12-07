import { Router, type RequestHandler } from 'express';
import type { AIAuthGuards } from './ai.routes.js';
import type { AISuggestionService } from './suggestion.service.js';

/**
 * UC23 "Suggested for You". Mounted on `/api/v1`, next to the UC22 router.
 *
 *   GET /ai/suggestions -> 200 { data: SuggestionsView }
 *
 * Customer session only (401 without a session, 403 for Distributor and Administrator). The
 * customer id comes from the session, never from the request. The response is never cached.
 * Errors are formatted by the app-level `aiErrorHandler`.
 */
export function createSuggestionRouter(service: AISuggestionService, auth: AIAuthGuards): Router {
  const router = Router();

  const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };

  router.get(
    '/ai/suggestions',
    noStore,
    auth.authenticate,
    auth.requireRole('CUSTOMER'),
    async (req, res) => {
      const data = await service.getSuggestions(req.auth!.userId);
      res.json({ data });
    },
  );

  return router;
}
