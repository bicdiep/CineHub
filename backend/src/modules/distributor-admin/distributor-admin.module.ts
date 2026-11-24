import type { Router } from 'express';
import type { Pool } from 'pg';
import { PgDistributorAdminRepository } from './distributor-admin.repository.js';
import {
  createDistributorAdminRouter,
  distributorAdminErrorHandler,
} from './distributor-admin.routes.js';
import type { AdminAuthGuards } from './distributor-admin.routes.js';
import { DistributorAdminService } from './distributor-admin.service.js';

export interface DistributorAdminModuleDeps {
  pool: Pool;
  accounts: AdminAuthGuards;
}

export interface DistributorAdminModule {
  router: Router;
  service: DistributorAdminService;
  errorHandler: typeof distributorAdminErrorHandler;
}

export function createDistributorAdminModule(
  deps: DistributorAdminModuleDeps,
): DistributorAdminModule {
  const repository = new PgDistributorAdminRepository();
  const service = new DistributorAdminService(deps.pool, repository);
  const router = createDistributorAdminRouter(service, deps.accounts);
  return { router, service, errorHandler: distributorAdminErrorHandler };
}
