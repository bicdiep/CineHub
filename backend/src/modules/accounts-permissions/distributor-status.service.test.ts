import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PoolClient } from 'pg';
import { PgAccountsRepository } from './accounts.repository.js';
import { AccountsError } from './accounts.types.js';
import { DistributorStatusService } from './distributor-status.service.js';

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

function createFakeClient(
  handler: (sql: string, params: unknown[]) => { rows: unknown[]; rowCount?: number },
): { tx: PoolClient; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];
  const tx = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      const res = handler(sql, params);
      return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
    },
  } as unknown as PoolClient;
  return { tx, queries };
}

const isAccountsError = (status: number, code: string) => (err: unknown) =>
  err instanceof AccountsError && err.status === status && err.code === code;

describe('DistributorStatusService (SAD v1.1 §4.1 UC15 status port)', () => {
  test('APPROVE updates PENDING_APPROVAL -> ACTIVE, clears reason to null, and never begins/commits tx', async () => {
    const reviewedAt = new Date('2026-11-27T08:15:00.000Z');
    const { tx, queries } = createFakeClient((sql) => {
      assert.match(sql, /UPDATE\s+distributor_profiles/i);
      assert.match(sql, /clock_timestamp\(\)/i);
      assert.match(sql, /approval_status\s*=\s*'PENDING_APPROVAL'/i);
      return { rows: [{ reviewed_at: reviewedAt }] };
    });

    const service = new DistributorStatusService(new PgAccountsRepository());
    const result = await service.setDistributorStatus(
      '42',
      'APPROVE',
      '1',
      'ignored-on-approve',
      tx,
    );

    assert.deepEqual(result, { approvalStatus: 'ACTIVE', reviewedAt });
    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0]!.params, ['42', 'ACTIVE', null, '1']);
    for (const q of queries) {
      assert.doesNotMatch(q.sql, /\b(BEGIN|COMMIT|ROLLBACK)\b/i);
    }
  });

  test('REJECT trims mandatory reason and persists REJECTED inside caller tx', async () => {
    const reviewedAt = new Date('2026-11-27T09:00:00.000Z');
    const { tx, queries } = createFakeClient(() => ({
      rows: [{ reviewed_at: reviewedAt }],
    }));

    const service = new DistributorStatusService(new PgAccountsRepository());
    const result = await service.setDistributorStatus(
      '15',
      'REJECT',
      '2',
      '  Mã số thuế không hợp lệ.  ',
      tx,
    );

    assert.deepEqual(result, { approvalStatus: 'REJECTED', reviewedAt });
    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0]!.params, ['15', 'REJECTED', 'Mã số thuế không hợp lệ.', '2']);
  });

  test('REJECT without non-empty reason throws 400 REJECTION_REASON_MANDATORY without querying DB', async () => {
    const { tx, queries } = createFakeClient(() => {
      throw new Error('should not query DB');
    });
    const service = new DistributorStatusService(new PgAccountsRepository());

    for (const blank of [null, '', '   \n\t  ']) {
      await assert.rejects(
        service.setDistributorStatus('15', 'REJECT', '2', blank, tx),
        isAccountsError(400, 'REJECTION_REASON_MANDATORY'),
      );
    }
    assert.equal(queries.length, 0);
  });

  test('validates distributorId, reviewerId, and overly long reason with 400 VALIDATION_FAILED', async () => {
    const { tx, queries } = createFakeClient(() => {
      throw new Error('should not query DB');
    });
    const service = new DistributorStatusService(new PgAccountsRepository());

    for (const badId of ['0', '-5', 'abc', '9223372036854775808']) {
      await assert.rejects(
        service.setDistributorStatus(badId, 'APPROVE', '1', null, tx),
        isAccountsError(400, 'VALIDATION_FAILED'),
      );
      await assert.rejects(
        service.setDistributorStatus('15', 'APPROVE', badId, null, tx),
        isAccountsError(400, 'VALIDATION_FAILED'),
      );
    }

    await assert.rejects(
      service.setDistributorStatus('15', 'REJECT', '1', 'x'.repeat(2001), tx),
      isAccountsError(400, 'VALIDATION_FAILED'),
    );
    assert.equal(queries.length, 0);
  });

  test('throws 404 DISTRIBUTOR_NOT_FOUND when profile does not exist and 409 ALREADY_REVIEWED when not pending', async () => {
    const missing = createFakeClient(() => ({ rows: [] }));
    const service = new DistributorStatusService(new PgAccountsRepository());

    await assert.rejects(
      service.setDistributorStatus('999', 'APPROVE', '1', null, missing.tx),
      isAccountsError(404, 'DISTRIBUTOR_NOT_FOUND'),
    );
    assert.equal(missing.queries.length, 2);

    const alreadyReviewed = createFakeClient((sql) => {
      if (/^UPDATE/i.test(sql.trim())) return { rows: [] };
      return { rows: [{ approval_status: 'ACTIVE' }] };
    });
    await assert.rejects(
      service.setDistributorStatus('42', 'REJECT', '1', 'Duplicate attempt', alreadyReviewed.tx),
      isAccountsError(409, 'ALREADY_REVIEWED'),
    );
    assert.equal(alreadyReviewed.queries.length, 2);
  });
});
