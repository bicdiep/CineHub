import type { Router } from 'express';
import type { Pool } from 'pg';
import { ApprovalController } from './approval.controller.js';
import { ApprovalPolicy } from './approval.policy.js';
import { PgApprovalRepository } from './approval.repository.js';
import { approvalErrorHandler, createApprovalRouter } from './approval.routes.js';
import type { ApprovalAuthGuards } from './approval.routes.js';
import { ApprovalService } from './approval.service.js';
import type { IAccountsDistributorAdmin } from './approval.types.js';

export type ApprovalAccountsDeps = ApprovalAuthGuards & {
  distributorStatusService: IAccountsDistributorAdmin;
};

export interface DistributorAdminModuleDeps {
  pool: Pool;
  accounts: ApprovalAccountsDeps;
}

export interface DistributorAdminModule {
  router: Router;
  approvalController: ApprovalController;
  approvalService: ApprovalService;
  errorHandler: typeof approvalErrorHandler;
}

export function createDistributorAdminModule(
  deps: DistributorAdminModuleDeps,
): DistributorAdminModule {
  const approvalPolicy = new ApprovalPolicy();
  const approvalRepository = new PgApprovalRepository();
  const approvalService = new ApprovalService(
    deps.pool,
    approvalRepository,
    deps.accounts.distributorStatusService,
    approvalPolicy,
  );
  const approvalController = new ApprovalController(approvalService);
  const router = createApprovalRouter(approvalController, deps.accounts);

  return {
    router,
    approvalController,
    approvalService,
    errorHandler: approvalErrorHandler,
  };
}
