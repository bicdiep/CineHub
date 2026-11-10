import express from 'express';

import { pool } from './database/pool.js';
import { HealthController } from './modules/health/health.controller.js';
import { PgHealthRepository } from './modules/health/health.repository.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { HealthService } from './modules/health/health.service.js';

const healthRepository = new PgHealthRepository(pool);
const healthService = new HealthService(healthRepository);
const healthController = new HealthController(healthService);

export const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use('/api/v1', createHealthRouter(healthController));

app.use((_request, response) => {
  response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

app.use(
  (
    error: unknown,
    _request: express.Request,
    response: express.Response,
    _next: express.NextFunction,
  ) => {
    void _next;
    console.error('Unhandled request error', error);
    response
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
  },
);
