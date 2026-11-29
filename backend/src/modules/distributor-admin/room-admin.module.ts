import type { Router } from 'express';
import type { Pool } from 'pg';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import { PgRoomAdminRepository } from './room-admin.repository.js';
import { createRoomAdminRouter, roomAdminErrorHandler } from './room-admin.routes.js';
import { RoomAdminService } from './room-admin.service.js';
import type { IBookingSeatGuard, ICinemaSetupQuery } from './room-admin.types.js';

export interface RoomAdminModuleDeps {
  pool: Pool;
  accounts: Pick<AccountsModule, 'authenticate' | 'requireRole' | 'requireCsrf'>;
}

export interface RoomAdminModule {
  router: Router;
  service: RoomAdminService;
  cinemaSetupQuery: ICinemaSetupQuery;
  bookingSeatGuard: IBookingSeatGuard;
  errorHandler: typeof roomAdminErrorHandler;
}

export function createRoomAdminModule(deps: RoomAdminModuleDeps): RoomAdminModule {
  const repo = new PgRoomAdminRepository();
  const service = new RoomAdminService(deps.pool, repo);
  const router = createRoomAdminRouter(service, deps.accounts);
  return {
    router,
    service,
    cinemaSetupQuery: service,
    bookingSeatGuard: service,
    errorHandler: roomAdminErrorHandler,
  };
}
