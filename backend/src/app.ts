import express from 'express';
import path from 'node:path';
import type { Pool } from 'pg';

import { createSchedulingModule } from './modules/scheduling/scheduling.module.js';
import { createAccountsModule } from './modules/accounts-permissions/accounts.module.js';
import type { AccountsConfig } from './modules/accounts-permissions/accounts.types.js';
import { createAIAssistantCore } from './modules/ai-assistant/ai.module.js';
import type {
  AIAssistantConfig,
  AIAssistantCore,
  AIAssistantModule,
} from './modules/ai-assistant/ai.module.js';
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
import { LocalFileStore } from './storage/file-store.js';
import type { FileStore } from './storage/file-store.js';
import { HealthController } from './modules/health/health.controller.js';
import { PgHealthRepository } from './modules/health/health.repository.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { HealthService } from './modules/health/health.service.js';

export interface CreateAppDeps {
  pool: Pool;
  accountsConfig: AccountsConfig;
  allowedOrigins?: string[];
  secureCookies?: boolean;
  simulateCheckout?: boolean;
  avatarStore?: FileStore;
  posterStore?: FileStore;
  aiCore?: AIAssistantCore;
  aiConfig?: AIAssistantConfig;
}

const DEFAULT_AI_CONFIG: AIAssistantConfig = {
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  geminiApiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  aiTimeoutMs: 10_000,
  maxSystemCallsPerDay: 1000,
  maxCustomerCallsPerDay: 5,
  summaryMaxWords: 150,
};

export function createApp(deps: CreateAppDeps) {
  const healthRepository = new PgHealthRepository(deps.pool);
  const healthService = new HealthService(healthRepository);
  const healthController = new HealthController(healthService);

  const avatarStore = deps.avatarStore ?? new LocalFileStore(path.resolve('uploads/avatars'));
  const posterStore = deps.posterStore ?? new LocalFileStore(path.resolve('uploads/posters'));

  const seatHoldingService = new SeatHoldingService(deps.pool);

  const accounts = createAccountsModule({
    pool: deps.pool,
    config: deps.accountsConfig,
    allowedOrigins: deps.allowedOrigins ?? ['http://localhost:5173', 'http://localhost:8080'],
    secureCookies: deps.secureCookies ?? false,
    revocation: seatHoldingService,
    avatarStore,
  });

  // `simulate` (UC08 A1 demo hook) is honoured outside production only.
  const checkout = new CheckoutService(deps.pool, deps.simulateCheckout ?? true);
  const catalog = createCatalogModule({ pool: deps.pool });
  const aiCore =
    deps.aiCore ??
    createAIAssistantCore({
      pool: deps.pool,
      config: deps.aiConfig ?? DEFAULT_AI_CONFIG,
    });
  const aiAssistant: AIAssistantModule = {
    ...aiCore,
    router: createAIRouter(aiCore.summaryService, accounts),
  };
  // UC23 "Suggested for You" reuses the AI primitives of CH-100 (provider, quota, coordinator).
  const aiSuggestions = createAISuggestionsModule({
    pool: deps.pool,
    auth: accounts,
    ai: aiCore,
  });
  const seatHoldController = new SeatHoldController(seatHoldingService);
  const seatHoldRouter = createSeatHoldRouter(seatHoldController, accounts);

  // Scheduling is initialized before distributorAdmin so UC19 receives the live gateway.
  const scheduling = createSchedulingModule({ pool: deps.pool, accounts });
  const distributorAdmin = createDistributorAdminModule({
    pool: deps.pool,
    accounts,
    posterStore,
    schedulingGateway: scheduling.service,
  });
  const roomAdmin = createRoomAdminModule({ pool: deps.pool, accounts });
  const pricingAdmin = createPricingModule({ pool: deps.pool, accounts });

  const app = express();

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

  return {
    app,
    accounts,
    aiAssistant,
    distributorAdmin,
    pricingAdmin,
    roomAdmin,
    scheduling,
    seatHoldingService,
  };
}
