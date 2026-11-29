import type { PoolClient } from 'pg';
import { PgAccountsRepository } from './accounts.repository.js';
import { AccountsError } from './accounts.types.js';
import type { DistributorApprovalStatus } from './accounts.types.js';

const MAX_BIGINT = 9223372036854775807n;

function isValidDatabaseId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_BIGINT;
}

export type DistributorReviewDecision = 'APPROVE' | 'REJECT';

export interface DistributorStatusUpdateResult {
  approvalStatus: Exclude<DistributorApprovalStatus, 'PENDING_APPROVAL'>;
  reviewedAt: Date;
}

/**
 * SAD v1.1 §4.0, §4.1, §4.4 D2: Accounts & Permissions owns Distributor and distributor_profiles.
 * Persists the UC15 DistributorApproval decision inside the caller-supplied transaction `tx`
 * without ever issuing BEGIN, COMMIT, or ROLLBACK.
 */
export class DistributorStatusService {
  constructor(private readonly repo = new PgAccountsRepository()) {}

  async setDistributorStatus(
    distributorId: string,
    decision: DistributorReviewDecision,
    reviewerId: string,
    reason: string | null,
    tx: PoolClient,
  ): Promise<DistributorStatusUpdateResult> {
    if (!isValidDatabaseId(distributorId) || !isValidDatabaseId(reviewerId)) {
      throw new AccountsError(400, 'VALIDATION_FAILED');
    }
    if (decision !== 'APPROVE' && decision !== 'REJECT') {
      throw new AccountsError(400, 'VALIDATION_FAILED');
    }

    let nextStatus: Exclude<DistributorApprovalStatus, 'PENDING_APPROVAL'>;
    let normalizedReason: string | null;
    if (decision === 'APPROVE') {
      nextStatus = 'ACTIVE';
      normalizedReason = null;
    } else {
      const trimmed = (reason ?? '').trim();
      if (!trimmed) {
        throw new AccountsError(400, 'REJECTION_REASON_MANDATORY');
      }
      if (trimmed.length > 2000) {
        throw new AccountsError(400, 'VALIDATION_FAILED');
      }
      nextStatus = 'REJECTED';
      normalizedReason = trimmed;
    }

    const updated = await this.repo.updateDistributorApprovalStatus(
      tx,
      distributorId,
      nextStatus,
      reviewerId,
      normalizedReason,
    );
    if (!updated) {
      const currentStatus = await this.repo.findDistributorApprovalStatus(tx, distributorId);
      if (!currentStatus) {
        throw new AccountsError(404, 'DISTRIBUTOR_NOT_FOUND');
      }
      throw new AccountsError(409, 'ALREADY_REVIEWED');
    }

    return {
      approvalStatus: nextStatus,
      reviewedAt: updated.reviewedAt,
    };
  }
}
