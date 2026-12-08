import express from 'express';

import { env } from './config/env.js';
import { createSchedulingModule } from './modules/scheduling/scheduling.module.js';
import { pool } from './database/pool.js';
import { accountsConfigFromEnv } from './modules/accounts-permissions/accounts.config.js';
import { createAccountsModule } from './modules/accounts-permissions/accounts.module.js';
import { aiAssistant as aiAssistantCore } from './modules/ai-assistant/ai.instance.js';
import type { AIAssistantModule } from './modules/ai-assistant/ai.module.js';
import { aiErrorHandler, createAIRouter } from './modules/ai-assistant/ai.routes.js';
import { createAISuggestionsModule } from './modules/ai-assistant/suggestion.module.js';
import {
  createCheckoutRouter,
  checkoutErrorHandler,
} from './modules/booking-ticketing/checkout.routes.js';
import { CheckoutService } from './modules/booking-ticketing/checkout.service.js';
import { createDistributorAdminModule } from './modules/distributor-admin/distributor-admin.module.js';
import { createPricingModule } from './modules/distributor-admin/pricing.module.js';
import { createRoomAdminModule } from './modules/distributor-admin/room-admin.module.js';
import { createCatalogModule } from './modules/movie-catalog/catalog.module.js';
import {
  getSeatHoldErrorMessage,
  SeatHoldController,
} from './modules/booking-ticketing/seat-hold.controller.js';
import { createSeatHoldRouter } from './modules/booking-ticketing/seat-hold.routes.js';
import { SeatHoldingService } from './modules/booking-ticketing/seat-hold.service.js';
import { SeatHoldError } from './modules/booking-ticketing/seat-hold.types.js';
import { createFileStore } from './storage/file-store.js';
import { HealthController } from './modules/health/health.controller.js';
import { PgHealthRepository } from './modules/health/health.repository.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { HealthService } from './modules/health/health.service.js';

const healthRepository = new PgHealthRepository(pool);
const healthService = new HealthService(healthRepository);
const healthController = new HealthController(healthService);

// UC03 avatars and UC11 posters: Supabase Storage when configured, so every machine that shares
// the database also sees the same files; otherwise the local folders.
const supabaseStorage = {
  supabaseUrl: env.SUPABASE_URL,
  supabaseServiceKey: env.SUPABASE_SERVICE_ROLE_KEY,
};
const avatarStore = createFileStore({
  ...supabaseStorage,
  bucket: env.SUPABASE_AVATAR_BUCKET,
  localDir: env.AVATAR_DIR,
});
const posterStore = createFileStore({
  ...supabaseStorage,
  bucket: env.SUPABASE_POSTER_BUCKET,
  localDir: env.POSTER_DIR,
});

export const seatHoldingService = new SeatHoldingService(pool);

export const accounts = createAccountsModule({
  pool,
  config: accountsConfigFromEnv(env),
  allowedOrigins: env.ALLOWED_ORIGINS,
  secureCookies: env.NODE_ENV === 'production',
  revocation: seatHoldingService,
  avatarStore,
});

// `simulate` (UC08 A1 demo hook) is honoured outside production only.
const checkout = new CheckoutService(pool, env.NODE_ENV !== 'production');
const catalog = createCatalogModule({ pool });
export const aiAssistant: AIAssistantModule = {
  ...aiAssistantCore,
  router: createAIRouter(aiAssistantCore.summaryService, accounts),
};
// UC23 "Suggested for You" reuses the AI primitives of CH-100 (provider, quota, coordinator).
const aiSuggestions = createAISuggestionsModule({
  pool,
  auth: accounts,
  ai: aiAssistantCore,
});
const seatHoldController = new SeatHoldController(seatHoldingService);
const seatHoldRouter = createSeatHoldRouter(seatHoldController, accounts);
const distributorAdmin = createDistributorAdminModule({
  pool,
  accounts,
  posterStore,
});
export const roomAdmin = createRoomAdminModule({ pool, accounts });
export const pricingAdmin = createPricingModule({ pool, accounts });
export const scheduling = createSchedulingModule({ pool, accounts });

export const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(accounts.originGuard);
app.use('/api/v1', createHealthRouter(healthController));
app.use('/api/v1/auth', accounts.router);
app.use('/api/v1/profile', accounts.profileRouter);
app.use('/api/v1', createCheckoutRouter(checkout, accounts));
app.use('/api/v1', catalog.router);
app.use('/api/v1', aiAssistant.router);
app.use('/api/v1', aiSuggestions.router);
app.use('/api/v1', roomAdmin.router);
app.use('/api/v1', pricingAdmin.router);
app.use('/api/v1', scheduling.router);
app.use('/api/v1', seatHoldRouter);
app.use('/api', seatHoldRouter);
app.use('/api/v1', distributorAdmin.router);

app.use((_request, response) => {
  response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

app.use(accounts.errorHandler);
app.use(roomAdmin.errorHandler);
app.use(pricingAdmin.errorHandler);
app.use(scheduling.errorHandler);
app.use(checkoutErrorHandler);
app.use(aiErrorHandler);
app.use(distributorAdmin.errorHandler);

app.use(
  (
    error: unknown,
    _request: express.Request,
    response: express.Response,
    _next: express.NextFunction,
  ) => {
    void _next;
    if (error instanceof SeatHoldError) {
      response.status(error.status).json({
        error: {
          code: error.code,
          message: getSeatHoldErrorMessage(error.code),
        },
      });
      return;
    }
    console.error('Unhandled request error', error);
    response
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
  },
);
