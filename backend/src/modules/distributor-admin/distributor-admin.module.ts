import { Router } from 'express';
import type { ErrorRequestHandler } from 'express';
import path from 'node:path';
import type { Pool } from 'pg';
import { PgBookingSalesRead } from '../booking-ticketing/booking-sales.read.js';
import { ApprovalController } from './approval.controller.js';
import { ApprovalPolicy } from './approval.policy.js';
import { PgApprovalRepository } from './approval.repository.js';
import { approvalErrorHandler, createApprovalRouter } from './approval.routes.js';
import type { ApprovalAuthGuards } from './approval.routes.js';
import { ApprovalService } from './approval.service.js';
import type { IAccountsDistributorAdmin } from './approval.types.js';
import { PgFilmSubmissionRepository } from './film-submission.repository.js';
import {
  createFilmSubmissionRouter,
  filmSubmissionErrorHandler,
} from './film-submission.routes.js';
import { FilmSubmissionService } from './film-submission.service.js';
import type { FileStore } from '../../storage/file-store.js';
import { PosterStorage } from './poster.storage.js';
import { createRevenueRouter } from './revenue.routes.js';
import { PgShowtimeRequestRepository } from './showtime-request.repository.js';
import {
  createShowtimeRequestRouter,
  showtimeRequestErrorHandler,
} from './showtime-request.routes.js';
import { ShowtimeRequestService } from './showtime-request.service.js';

export type ApprovalAccountsDeps = ApprovalAuthGuards & {
  distributorStatusService: IAccountsDistributorAdmin;
};

export interface DistributorAdminModuleDeps {
  pool: Pool;
  accounts: ApprovalAccountsDeps;
  posterDir?: string;
  /** Takes precedence over posterDir. */
  posterStore?: FileStore;
}

export interface DistributorAdminModule {
  router: Router;
  approvalController: ApprovalController;
  approvalService: ApprovalService;
  filmSubmissionService: FilmSubmissionService;
  showtimeRequestService: ShowtimeRequestService;
  errorHandler: ErrorRequestHandler;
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
  const approvalRouter = createApprovalRouter(approvalController, deps.accounts);

  const posterStorage = new PosterStorage(
    deps.posterStore ?? deps.posterDir ?? path.resolve('uploads/posters'),
  );
  const filmSubmissionRepository = new PgFilmSubmissionRepository();
  const filmSubmissionService = new FilmSubmissionService(
    deps.pool,
    filmSubmissionRepository,
    posterStorage,
  );
  const filmSubmissionRouter = createFilmSubmissionRouter(filmSubmissionService, deps.accounts);

  const showtimeRequestRepository = new PgShowtimeRequestRepository();
  const showtimeRequestService = new ShowtimeRequestService(deps.pool, showtimeRequestRepository);
  const showtimeRequestRouter = createShowtimeRequestRouter(showtimeRequestService, deps.accounts);

  const router = Router();
  router.use(approvalRouter);
  router.use(filmSubmissionRouter);
  router.use(showtimeRequestRouter);
  router.use(createRevenueRouter(new PgBookingSalesRead(deps.pool), deps.accounts));

  const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
    approvalErrorHandler(error, req, res, (nextError?: unknown) => {
      if (nextError !== undefined) {
        filmSubmissionErrorHandler(nextError, req, res, (thirdError?: unknown) => {
          if (thirdError !== undefined) {
            showtimeRequestErrorHandler(thirdError, req, res, next);
          } else {
            next();
          }
        });
      } else {
        next();
      }
    });
  };

  return {
    router,
    approvalController,
    approvalService,
    filmSubmissionService,
    showtimeRequestService,
    errorHandler,
  };
}
