import { Router } from 'express';

import type { HealthController } from './health.controller.js';

export function createHealthRouter(controller: HealthController): Router {
  const router = Router();

  router.get('/health', controller.getHealth);
  router.get('/ready', controller.getReadiness);

  return router;
}
