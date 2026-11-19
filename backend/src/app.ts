import express from 'express';

import { env } from './config/env.js';
import { pool } from './database/pool.js';
import { accountsConfigFromEnv } from './modules/accounts-permissions/accounts.config.js';
import { createAccountsModule } from './modules/accounts-permissions/accounts.module.js';
import {
  createCheckoutRouter,
  checkoutErrorHandler,
} from './modules/booking-ticketing/checkout.routes.js';
import { CheckoutService } from './modules/booking-ticketing/checkout.service.js';
import { createCatalogModule } from './modules/movie-catalog/catalog.module.js';
import { HealthController } from './modules/health/health.controller.js';
import { PgHealthRepository } from './modules/health/health.repository.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { HealthService } from './modules/health/health.service.js';

const healthRepository = new PgHealthRepository(pool);
const healthService = new HealthService(healthRepository);
const healthController = new HealthController(healthService);

const accounts = createAccountsModule({
  pool,
  config: accountsConfigFromEnv(env),
  allowedOrigins: env.ALLOWED_ORIGINS,
  secureCookies: env.NODE_ENV === 'production',
  // TODO(SCRUM-71): replace with SeatHoldingService once seat holding is merged.
  revocation: { async releaseHoldsOfSession() {} },
});

// `simulate` (UC08 A1 demo hook) is honoured outside production only.
const checkout = new CheckoutService(pool, env.NODE_ENV !== 'production');
const catalog = createCatalogModule({ pool });

export const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(accounts.originGuard);
app.use('/api/v1', createHealthRouter(healthController));
app.use('/api/v1/auth', accounts.router);
app.use('/api/v1', createCheckoutRouter(checkout, accounts));
app.use('/api/v1', catalog.router);

app.use((_request, response) => {
  response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

app.use(accounts.errorHandler);
app.use(checkoutErrorHandler);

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
