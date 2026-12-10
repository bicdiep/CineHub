# Checkout, simulated payment and e-ticket — CH-72 (UC08 steps 3-9)

## Scope

Payment page (summary, remaining hold time, method, Pay / Cancel), simulated payment with
Success / Failure / Cancelled, one transaction for payment + booking + tickets + SOLD seats,
a unique QR token per ticket, and the e-ticket page. Booking history is in
`booking-history-integration.md` (CH-102); cancelling a booking (UC10) is in `booking-cancellation-integration.md` (CH-120).

## API (all under `/api/v1`, Customer session cookie, CSRF header on POST)

| Method and path                      | Purpose                                               | Errors                                                                                                        |
| :----------------------------------- | :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| `GET /holds/:holdId/payment-summary` | Payment page data and the server clock (`serverTime`) | 404 `HOLD_NOT_FOUND`, 409 `HOLD_NOT_ACTIVE`, 409 `HOLD_EXPIRED`                                               |
| `POST /payments`                     | `{holdId, method, idempotencyKey}` — confirm payment  | 404 `HOLD_NOT_FOUND`, 409 `HOLD_NOT_ACTIVE`, `HOLD_EXPIRED`, `SHOWTIME_UNAVAILABLE`, `IDEMPOTENCY_KEY_REUSED` |
| `POST /payments/cancel`              | `{holdId, idempotencyKey}` — leave the payment page   | same as above                                                                                                 |
| `GET /bookings/:bookingId`           | E-ticket data, owner only (others get 404)            | 404 `BOOKING_NOT_FOUND`                                                                                       |

`POST /payments` returns `201` with `result: "SUCCESS"`, `bookingId`, `bookingCode`, or `200`
with `result: "FAILURE"` / `"CANCELLED"`. Business conflicts use `{ "error": { "code": ... } }`.
Methods: `MOMO`, `ZALOPAY_VNPAY_QR`, `SIMULATED_ATM`. No card data is collected.

`simulate: "FAILURE"` in the `POST /payments` body forces the Failure flow for demos (UC08 A1).
It is honoured only when `NODE_ENV !== 'production'` and is ignored otherwise.

## Checkout transaction (SAD 4.3 invariants)

`CheckoutService.settle` runs in one transaction with this lock order, identical to
`SeatHoldingService.releaseHold` and `expireHolds`:

1. session + user `FOR SHARE`, then the idempotency receipt
2. showtime `FOR SHARE`
3. hold `FOR UPDATE`
4. inventory rows of the hold, ascending `seat_id`, `FOR UPDATE`
5. `clock_timestamp()` is read only after every lock

| Outcome                       | What is written                                                                                  |
| :---------------------------- | :----------------------------------------------------------------------------------------------- |
| Success                       | booking, one ticket per seat, seats `SOLD`, hold `CONVERTED`, payment `SUCCESS` — all or nothing |
| Failure / Cancelled           | seats `AVAILABLE`, hold `RELEASED`, payment `FAILURE` / `CANCELLED` without a booking            |
| Hold expired at payment time  | seats released, hold `EXPIRED`, `409 HOLD_EXPIRED`, no payment row                               |
| Showtime started or cancelled | seats released, `409 SHOWTIME_UNAVAILABLE`                                                       |

- The amount is the sum of the hold-time price snapshot, computed in SQL. The client never sends it.
- Tickets are created by one `INSERT ... SELECT` from `hold_items`. The QR token is
  `CH1-` + 32 hex characters from `gen_random_uuid()`; it carries no personal data.
- Number of tickets = seats turned `SOLD` = seats locked for the hold, otherwise the whole
  transaction is rolled back (`CHECKOUT_INVARIANT_VIOLATED`).
- `payments.hold_id` and `bookings.hold_id` are UNIQUE, so a hold ends at most once even if the
  idempotency layer were bypassed.

## Decisions to confirm against UCS v1.2 (A1-A3)

- Failure and Cancelled end the hold (the schema comment says one attempt ends a hold).
- A hold that expired before the click records no payment row.
- The "choose seats again" link is `seatSelectionPath()` in `features/booking/bookingApi.ts`.

## Tests

`backend/src/modules/booking-ticketing/checkout.integration.test.ts` loads the real migrations
001-004 and 007 into a random schema and covers success, replay, expiry, Failure, Cancelled,
ownership, revoked session, started showtime, injected rollback, pay-vs-cancel and
pay-vs-sweeper races. It needs `TEST_DATABASE_URL` (a database whose name contains `test`),
like the seat-hold suite, and creates the `btree_gist` extension if it is missing.

The QR code is generated in the browser by `shared/utils/qr.ts` (no dependency added).
