import type { Router } from 'express';
import type { Pool } from 'pg';
import { PgCatalogRepository } from './catalog.repository.js';
import { createCatalogRouter } from './catalog.routes.js';
import { CatalogService } from './catalog.service.js';

export interface CatalogModule {
  router: Router;
  service: CatalogService;
}

export function createCatalogModule(deps: { pool: Pool }): CatalogModule {
  const service = new CatalogService(new PgCatalogRepository(deps.pool));
  return { router: createCatalogRouter(service), service };
}
