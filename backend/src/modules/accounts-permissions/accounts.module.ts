import type { Router } from 'express';
import type { Pool } from 'pg';
import path from 'node:path';
import { createAccountsMiddleware } from './accounts.middleware.js';
import { PgAccountsRepository } from './accounts.repository.js';
import { accountsErrorHandler, createAccountsRouter } from './accounts.routes.js';
import { AccountsService } from './accounts.service.js';
import type { AccountsConfig, SessionRevocationHook } from './accounts.types.js';
import type { FileStore } from '../../storage/file-store.js';
import { AvatarStorage } from './avatar.storage.js';
import { DistributorStatusService } from './distributor-status.service.js';
import { createProfileRouter } from './profile.routes.js';
import { ProfileService } from './profile.service.js';

export interface AccountsModuleDeps {
  pool: Pool;
  config: AccountsConfig;
  allowedOrigins: string[];
  secureCookies: boolean;
  /** Required, not optional: without it, logout would leave seats held. */
  revocation: SessionRevocationHook;
  /** Where UC03 avatars are stored: a file store, or a local folder (default ./uploads/avatars). */
  avatarDir?: string;
  avatarStore?: FileStore;
}

export interface AccountsModule {
  router: Router;
  /** UC03 Manage Profile: mount at `/api/v1/profile`. */
  profileRouter: Router;
  service: AccountsService;
  profileService: ProfileService;
  distributorStatusService: DistributorStatusService;
  originGuard: ReturnType<typeof createAccountsMiddleware>['originGuard'];
  authenticate: ReturnType<typeof createAccountsMiddleware>['authenticate'];
  requireCsrf: ReturnType<typeof createAccountsMiddleware>['requireCsrf'];
  requireRole: ReturnType<typeof createAccountsMiddleware>['requireRole'];
  /** Register after routes if originGuard/authenticate are used outside `router`. */
  errorHandler: typeof accountsErrorHandler;
}

export function createAccountsModule(deps: AccountsModuleDeps): AccountsModule {
  const repo = new PgAccountsRepository();
  const service = new AccountsService(deps.pool, deps.config, deps.revocation, repo);
  const distributorStatusService = new DistributorStatusService(repo);
  const mw = createAccountsMiddleware(service, deps.allowedOrigins);
  const router = createAccountsRouter(service, mw, {
    secureCookies: deps.secureCookies,
    sessionTtlSeconds: deps.config.sessionTtlSeconds,
  });
  const profileService = new ProfileService(
    deps.pool,
    new AvatarStorage(deps.avatarStore ?? deps.avatarDir ?? path.resolve('uploads', 'avatars')),
    deps.revocation,
    deps.config.bcryptCost,
  );
  const profileRouter = createProfileRouter(profileService, mw);
  return {
    router,
    profileRouter,
    service,
    profileService,
    distributorStatusService,
    errorHandler: accountsErrorHandler,
    ...mw,
  };
}
