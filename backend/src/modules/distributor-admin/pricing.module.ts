import type { Router } from 'express';
import type { Pool } from 'pg';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import { PricingController } from './pricing.controller.js';
import { PricingPolicy } from './pricing.policy.js';
import { PgPricingRepository } from './pricing.repository.js';
import { createPricingRouter, pricingErrorHandler } from './pricing.routes.js';
import { PricingService } from './pricing.service.js';

export interface PricingModuleDeps {
  pool: Pool;
  accounts: Pick<AccountsModule, 'authenticate' | 'requireRole' | 'requireCsrf'>;
}

export interface PricingModule {
  router: Router;
  controller: PricingController;
  service: PricingService;
  errorHandler: typeof pricingErrorHandler;
}

export function createPricingModule(deps: PricingModuleDeps): PricingModule {
  const repo = new PgPricingRepository();
  const policy = new PricingPolicy();
  const service = new PricingService(deps.pool, repo, policy);
  const controller = new PricingController(service);
  const router = createPricingRouter(controller, deps.accounts);

  return {
    router,
    controller,
    service,
    errorHandler: pricingErrorHandler,
  };
}
