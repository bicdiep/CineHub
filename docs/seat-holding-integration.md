# Seat-holding integration — SCRUM-71

## Scope

`backend/src/modules/booking-ticketing/` contains the migrated service, parameterized SQL
repository, input/DTO contracts and expiry worker. It adapts the SCRUM-29 prototype to the
shared skeleton and SCRUM-51 database design (attachment 10130), using BIGINT decimal strings,
`sessions`, `holds`, `hold_items`, `showtime_seat_inventory` and `seat_type_prices`.

This is the Elaboration service integration. HTTP controllers, JWT verification, CSRF/Origin,
frontend countdown and route registration remain the SCRUM-70/87 integration boundary. No
unauthenticated hold endpoint is mounted while Accounts is still being integrated.

## Contracts for Accounts and UC07 API work

```ts
const service = new SeatHoldingService(pool);
// ctx is produced by verified Accounts middleware; never accept userId/jti from a body.
const ctx = { userId: '1', jti: verifiedJwt.jti };
await service.createHold(ctx, {
  showtimeId: '1',
  seatIds: ['10', '11'],
  idempotencyKey: requestKey,
});
await service.releaseHold(ctx, { holdId: '5', idempotencyKey: requestKey });
await service.getSeatMap(ctx, '1');
```

IDs, prices and totals are decimal strings (JSON-safe BIGINT); timestamps are UTC ISO strings.
Creation returns `{status: 201, data: {holdId, showtimeId, expiresAt, items, totalAmount},
serverTime, replayed}`. `items` contains seat/type IDs, type code and snapshot unit price.
Business conflicts use `data.code`, with unavailable seat IDs but no owner identifiers.
Ownership failures return 404; invalid/current sessions throw `SeatHoldError(401/403, code)`;
input errors are Zod errors for the future controller to map to 400. `serverTime` is fresh even
on receipt replay. Do not renew the original deadline when handling a retry or page reload.

Prices use the one configured currency of the final dataset, as specified by the current DB
design; neither price table nor hold items has a currency column. This removes the prototype's
mixed-currency summation assumption without inventing multiple currencies or confirming NFR10.
Currency changes need a defined migration, not reinterpretation of historical snapshots.

Accounts logout must lock the current `sessions` row `FOR UPDATE`, call
`releaseHoldsOfSession(jti, tx)`, revoke the session, and commit on the **same client**. This
method neither starts nor commits an outer transaction. Ordinary hold mutations lock the
session/user `FOR SHARE`; signatures/issuer/audience, HttpOnly cookies, CSRF and Origin remain
the caller's responsibility. Other live sessions remain independent.

The worker starts with the API server and drains before pool shutdown. Set
`SEAT_HOLD_SWEEP_ENABLED=false` when running a separate process or maintaining the database;
`SEAT_HOLD_SWEEP_INTERVAL_MS` defaults to 1000. Sweeps never overlap. If base migrations are
absent, the worker reports `STORAGE_NOT_MIGRATED` and checks again after 30 seconds; it does
not create tables or interfere with health routes.

## Data/transaction rules

- One checked-out client: session/user guard -> receipt -> shared showtime guard ->
  existing hold if applicable -> inventory sorted by numeric seat ID.
- Recheck database `clock_timestamp()` after lock waits. Deadline is exactly that time plus
  600 seconds. A started/cancelled showtime or inactive room rejects acquisition independently.
- Acquire 1–8 distinct active, non-blocked seats, all or none. Couple counts as one unit.
  Read prices on the server; preserve immutable snapshots and exact BIGINT arithmetic.
- A new key never replaces an old hold. Same key/canonical payload replays one outcome;
  a changed payload throws `IDEMPOTENCY_KEY_REUSED`. Business conflicts persist in receipts;
  unexpected errors roll back inventory, hold/items and receipt together. Deadlock/serialization
  retries are bounded and revalidate current state.
- Room status is read with the showtime guard. Room deactivation must obey UC17 (no upcoming
  showtimes); Booking does not take an extra room lock after the showtime and invert Scheduling's
  room-before-showtime lock order.
- Expired HELD is effectively AVAILABLE before cleanup. Old workers/releases update only
  the expected hold owner and never clear SOLD or a replacement hold. Missing inventory is
  UNAVAILABLE, not a fabricated free seat.

## Schema prerequisite and verification

The current `main` branch has **no executable initial migration** from SCRUM-51, only
`db/migrations/README.md`. Apply Khang's reviewed complete migration before enabling real
booking data. The test fixture is an isolated compatibility subset with real PostgreSQL
constraints, not a substitute application migration or evidence of full schema acceptance.

```bash
npm ci
npm run lint
npm run format:check
npm run typecheck
# Use a dedicated database whose name contains "test".
TEST_DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/cinehub_test npm test
npm run build
```

Tests create a random isolated schema, seed fictional rows, then drop only that schema.
Without `TEST_DATABASE_URL`, the PostgreSQL suite is explicitly skipped; CI provisions
PostgreSQL 18 and sets the URL so concurrency tests must run. Tests cover races, partial
conflicts, replay, lock-wait clock checks, old owners/workers, precise prices, logout handoff,
input/role guards and injected rollback. They do not certify 100-user latency, final schema
migrations, full JWT HTTP integration, checkout, QR or refunds.

Review/merge: Khang validates schema/session compatibility; Triêm validates concurrency.
Configuration manager merges the reviewed PR before SCRUM-64 tags `elaboration-baseline`.
