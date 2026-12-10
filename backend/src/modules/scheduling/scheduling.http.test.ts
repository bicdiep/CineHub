import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import express from 'express';
import { accountsErrorHandler } from '../accounts-permissions/accounts.routes.js';
import { AccountsError } from '../accounts-permissions/accounts.types.js';
import type { UserRole } from '../accounts-permissions/accounts.types.js';
import { createSchedulingRouter, schedulingErrorHandler } from './scheduling.module.js';
import type { SchedulingService } from './scheduling.service.js';

let base: string,
  server: ReturnType<express.Express['listen']>,
  calls = 0;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    createSchedulingRouter(
      {
        async getShowtime(id: string, actor: { userId: string }) {
          calls++;
          return { showtime: { showtimeId: id }, actor: actor.userId };
        },
        async editShowtime(id: string, _input: unknown, actor: { userId: string }) {
          calls++;
          return { showtime: { showtimeId: id }, actor: actor.userId };
        },
        async cancelShowtime(id: string, _input: unknown, actor: { userId: string }) {
          calls++;
          return { showtime: { showtimeId: id, status: 'CANCELLED' }, actor: actor.userId };
        },
        async getOverview() {
          return { movies: [], rooms: [], showtimes: [], cleaningMinutesDefault: 15 };
        },
        async createShowtimeBatch() {
          calls++;
          return {
            status: 'REJECTED',
            showtimes: [],
            failures: [
              {
                candidateIndex: 0,
                result: {
                  status: 'CONFLICT',
                  conflictingShowtimes: [],
                  conflictingCandidateIndexes: [1],
                  nearestAvailableStartTimes: [],
                },
              },
            ],
          };
        },
      } as unknown as SchedulingService,
      {
        authenticate(req, _res, next) {
          const role = req.headers['x-test-role'];
          if (!role || typeof role !== 'string')
            return next(new AccountsError(401, 'SESSION_INVALID'));
          req.auth = { userId: '1', role: role as UserRole, jti: 'test', distributorStatus: null };
          next();
        },
        requireRole:
          (...roles: UserRole[]) =>
          (req, _res, next) => {
            if (!req.auth || !roles.includes(req.auth.role))
              return next(new AccountsError(403, 'FORBIDDEN'));
            next();
          },
        requireCsrf(req, _res, next) {
          if (req.headers['x-csrf-token'] !== 'test')
            return next(new AccountsError(403, 'CSRF_INVALID'));
          next();
        },
      },
    ),
  );
  app.use(schedulingErrorHandler);
  app.use(accountsErrorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(
  () =>
    new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
);
const drafts = [{ movieId: '1', roomId: '1', startTime: '2099-01-01T10:00:00+07:00' }];

test('UC26 edit, cancel and detail are Admin-only and no-store; writes require CSRF', async () => {
  for (const [method, path] of [
    ['GET', '/admin/showtimes/1'],
    ['PATCH', '/admin/showtimes/1'],
    ['POST', '/admin/showtimes/1/cancel'],
  ]) {
    assert.equal((await fetch(base + path, { method })).status, 401);
    for (const role of ['CUSTOMER', 'DISTRIBUTOR'])
      assert.equal(
        (await fetch(base + path, { method, headers: { 'x-test-role': role } })).status,
        403,
      );
    if (method !== 'GET') {
      const before = calls;
      assert.equal(
        (await fetch(base + path, { method, headers: { 'x-test-role': 'ADMIN' } })).status,
        403,
      );
      assert.equal(calls, before);
    }
  }
  const detail = await fetch(base + '/admin/showtimes/1', { headers: { 'x-test-role': 'ADMIN' } });
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get('cache-control'), 'no-store');
});

test('UC26 strict mutation contracts reject spoofing, bad dates/id, missing version and blank reason', async () => {
  const options = {
    headers: { 'x-test-role': 'ADMIN', 'x-csrf-token': 'test', 'content-type': 'application/json' },
  };
  const valid = { ...drafts[0], expectedVersion: 'a'.repeat(32) };
  const before = calls;
  for (const body of [
    { ...valid, updatedBy: '9' },
    { ...valid, startTime: '2099-02-30T10:00:00+07:00' },
    { ...valid, startTime: '2099-01-01T10:00:00' },
    drafts[0],
  ])
    assert.equal(
      (
        await fetch(base + '/admin/showtimes/1', {
          ...options,
          method: 'PATCH',
          body: JSON.stringify(body),
        })
      ).status,
      400,
    );
  for (const body of [
    { reason: ' ', expectedVersion: valid.expectedVersion },
    { reason: 'Test' },
    { reason: 'Test', expectedVersion: valid.expectedVersion, cancelledBy: '9' },
  ])
    assert.equal(
      (
        await fetch(base + '/admin/showtimes/1/cancel', {
          ...options,
          method: 'POST',
          body: JSON.stringify(body),
        })
      ).status,
      400,
    );
  assert.equal(
    (await fetch(base + '/admin/showtimes/abc', { headers: options.headers })).status,
    400,
  );
  assert.equal(calls, before);
  const response = await fetch(base + '/admin/showtimes/1', {
    ...options,
    method: 'PATCH',
    body: JSON.stringify(valid),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.actor, '1');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(
    (
      await fetch(base + '/admin/showtimes/1/cancel', {
        ...options,
        method: 'POST',
        body: JSON.stringify({ reason: 'Test', expectedVersion: valid.expectedVersion }),
      })
    ).status,
    200,
  );
});
test('UC20 routes require authenticated Admin and no-store', async () => {
  assert.equal((await fetch(base + '/admin/showtimes')).status, 401);
  for (const role of ['CUSTOMER', 'DISTRIBUTOR'])
    assert.equal(
      (await fetch(base + '/admin/showtimes', { headers: { 'x-test-role': role } })).status,
      403,
    );
  const res = await fetch(base + '/admin/showtimes', { headers: { 'x-test-role': 'ADMIN' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});
test('write requires valid CSRF before invoking SchedulingService', async () => {
  const before = calls;
  const res = await fetch(base + '/admin/showtimes', {
    method: 'POST',
    headers: { 'x-test-role': 'ADMIN', 'content-type': 'application/json' },
    body: JSON.stringify({ drafts }),
  });
  assert.equal(res.status, 403);
  assert.equal(calls, before);
});
test('unknown fields / empty batches are rejected before service; conflicts return all domain failures', async () => {
  const options = {
    method: 'POST',
    headers: { 'x-test-role': 'ADMIN', 'x-csrf-token': 'test', 'content-type': 'application/json' },
  };
  for (const body of [{ drafts: [] }, { drafts, actorId: '2' }])
    assert.equal(
      (await fetch(base + '/admin/showtimes', { ...options, body: JSON.stringify(body) })).status,
      400,
    );
  const res = await fetch(base + '/admin/showtimes', {
    ...options,
    body: JSON.stringify({ drafts }),
  });
  assert.equal(res.status, 409);
  const payload = await res.json();
  assert.equal(payload.error.code, 'SCHEDULE_REJECTED');
  assert.deepEqual(payload.error.result.failures[0].result.conflictingCandidateIndexes, [1]);
});
