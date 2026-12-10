# Cancel Ticket — CH-120 (UC10)

A customer cancels a **whole booking** from its details (UC09, extension point "Booking details
displayed"), following UCS v1.2 section 2.10. Depends on CH-102 (SCRUM-120, booking history). One
transaction sets the booking and all its tickets to Cancelled, frees the seats (SOLD → AVAILABLE) and
records the refund.

## HTTP contract (under `/api/v1`, Customer session cookie, CSRF token, never cached)

`POST /bookings/:bookingId/cancel` with body `{ "idempotencyKey": "<uuid>" }` (nothing else is accepted):

- 200 `CancelBookingView`: `bookingId, bookingCode, status: "CANCELLED", displayStatus: "CANCELLED",
cancelledAt, ticketsCancelled, refund: { amount, status }`, plus `serverTime` and `replayed`.
- 409 `CANCELLATION_WINDOW_CLOSED`: A1, the showtime starts in less than `cancel_before_hours` hours.
- 409 `SHOWTIME_PASSED` and 409 `BOOKING_ALREADY_CANCELLED`: A2.
- 409 `IDEMPOTENCY_KEY_REUSED`: the same key was used for another booking.
- 404 `BOOKING_NOT_FOUND`: not the customer's booking, or no such booking (no hint which).
- 400 `VALIDATION_FAILED`: a body with another field, a missing key or an id that is not a number.
- 401 without a session, 403 for Administrator and Distributor or without the CSRF token.
- Any other failure (A4): 500, and the booking is exactly as it was; the same key can be retried.

`GET /bookings/:bookingId` (UC09) now also returns what the screen needs for UC10:

- `cancellation`: `{ allowed, blockedBy, cutoffHours, cutoffAt, refundAmount }`. `blockedBy` is
  `ALREADY_CANCELLED`, `SHOWTIME_PASSED` or `WITHIN_CUTOFF` (null when allowed); `refundAmount` is
  what a cancellation would refund now (null when not allowed). Computed with the database clock; it
  is a hint for the screen, the POST checks the rule again.
- `refund`: `{ amount, status }` recorded when the booking was cancelled, otherwise null.

## The rule (UCS 2.10 step 2, A1, A2)

Checked on the server, with the **database clock**, after every lock (UCS special requirement):

1. Booking already cancelled → `BOOKING_ALREADY_CANCELLED`.
2. Showtime started or ended (`start_time <= now`) → `SHOWTIME_PASSED`.
3. Less than `cancel_before_hours` before the start → `CANCELLATION_WINDOW_CLOSED`.
4. Otherwise allowed. Exactly 2 hours before the start is still allowed ("at least 2 hours").

`cancel_before_hours` is read from `system_settings` (seeded as 2 by `007`); a missing or malformed
value means 2. The rules are in `booking-cancellation.ts`, without SQL, and unit-tested.

Only the whole booking can be cancelled: there is no route, field or button for a single ticket.

## One transaction, in the SAD 4.3 lock order (`CheckoutService.cancelBooking`)

Behind the same idempotency receipt as payment, so a retry after a lost answer returns the stored
result (`replayed: true`) and never cancels or refunds twice. Inside it:

1. session (receipt) → showtime `FOR SHARE` → booking `FOR UPDATE` → the booking's seats
   `FOR UPDATE` in ascending `seat_id` (the order of hold, release and pay) → **then** the clock;
2. the rule above; a refusal is a 409 and nothing is written;
3. tickets `VALID → CANCELLED` (their QR codes stop being valid), seats `SOLD → AVAILABLE` with
   `booking_id`, `hold_id` and `expires_at` cleared, booking `VALID → CANCELLED` with `cancelled_at`,
   and one `refunds` row for the payment of the booking.

Invariants checked inside the transaction; if one fails the transaction rolls back and nothing
changed (A4): at least one ticket; tickets cancelled = seats freed; every seat of the booking was
SOLD; the booking was VALID; a successful payment exists. `refunds.booking_id` and
`refunds.payment_id` are UNIQUE, so a booking is refunded at most once even if the code were wrong.
The booking, its hold and its payment stay as history. Revenue (UC14, UC21) counts only VALID tickets
of VALID bookings, so a cancelled booking leaves the statistics by itself.

## Refund

The detailed refund rule is not part of UCS v1.2 (Vision F4.3, decided in a later assignment).
`refundFor()` in `booking-cancellation.ts` is the one place to change: today the **whole amount paid**
is refunded and recorded as `COMPLETED`, exactly like the cancelled bookings of the demo seed
(`database/seeds/demo.sql`). Payment is simulated, so the refund is simulated too.

## Frontend

`features/booking/CancelBookingAction.tsx` is registered in `BOOKING_ACTIONS`
(`bookingExtensions.tsx`), so it appears after the tickets in the booking details:

- Step 1: "Hủy đơn vé", for a VALID booking only. If the rule already says no (A1/A2) the reason is
  shown instead of the button.
- Step 3: a confirmation with the booking, every ticket and the refund amount; step 4: "Xác nhận
  hủy" or "Quay lại" (A3, also with the Escape key; nothing is sent).
- Step 6: a success message, and the booking reloads as cancelled (badge, cancellation time, refund,
  QR codes hidden). A1/A2 from the server: the message of the rule, and the page shows the real state.
  A4: "Hủy đơn vé không thành công. Đơn vé của bạn chưa bị thay đổi." and the same confirmation can be
  retried (same key).

## Database

No migration: `bookings.cancelled_at`, `refunds` and the partial unique index on valid tickets are in
`004_booking.sql`. A freed seat can be sold again at once because only VALID tickets are unique per
(showtime, seat).

## Notes against the ticket and UCS v1.2

1. UCS step 6 says "the updated booking history". The success message is shown on the booking
   details, which reload as cancelled; "← Lịch sử đặt vé" leads to the history, which shows it as
   Đã hủy.
2. A booking whose showtime has ended (status Past) is not offered for cancellation; its showtime is
   in the past anyway (A2).
3. The refund amount and status are a placeholder (above). Ask the team to settle F4.3.

## Tests

- `booking-cancellation.test.ts` (no database): the rule, its boundaries, the setting, the refund.
- `checkout.cancel.unit.test.ts` (no database, fakes): the lock and clock order, A1/A2, every broken
  invariant rolls back, replay and key reuse, input validation.
- `checkout.integration.test.ts` (needs `TEST_DATABASE_URL`): all tables and seats after a
  cancellation, seats bought again at once, A1/A2, the setting, retry, ownership, two simultaneous
  cancellations, a failure inside the transaction, and the details for the screen.
- `checkout.routes.test.ts`: session, role, CSRF, the customer comes from the session, error envelope.
