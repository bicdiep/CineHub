# View Booking History — CH-102 (UC09)

The customer's booking history (newest first, status Valid / Past / Cancelled) and the details of
one booking with the QR e-ticket of every seat, following UCS v1.2 section 2.9. Depends on CH-72
(SCRUM-89, checkout and QR tickets). Cancelling a booking (UC10) is a separate ticket and plugs in
at the extension point described below.

## HTTP contract (under `/api/v1`, Customer session cookie, GET only, never cached)

- `GET /bookings/me` → 200 `{ bookings: BookingListItem[] }`, newest first (`created_at DESC, id DESC`).
- `GET /bookings/:bookingId` → 200 `BookingView` · 404 `BOOKING_NOT_FOUND` · 400 `VALIDATION_FAILED`
  for an id that is not a number.
- Both: 401 without a session, 403 for Administrator and Distributor.

`BookingListItem` = `bookingId, bookingCode, status, displayStatus, totalAmount, createdAt,
movieTitle, roomName, screenType, startTime, ticketCount, seats` (`seats` are labels such as
`["A1", "A2"]` in seating-chart order). `BookingView` has the same fields except `ticketCount` and
`seats`, plus `cancelledAt` and `tickets: { ticketId, seatLabel, seatType, unitPrice, qrCode, status }[]`.
Amounts are decimal strings.

### Only the customer's own bookings (server side)

The user id is read from the verified session (`req.auth`), never from the URL, query or body, and the
SQL filters on it (`WHERE b.user_id = $1` for the list, `b.id = $1 AND b.user_id = $2` for the details).
Someone else's booking answers 404, the same as a booking that does not exist, whatever its status.

### Status

The database stores only `VALID` or `CANCELLED` (`bookings.status`, unchanged). The history shows
`displayStatus`, derived by `bookingDisplayStatus()` (`booking-status.ts`) with the database clock:

- `CANCELLED`: the booking was cancelled (UC10).
- `PAST`: not cancelled and the showtime has **ended** (`showtimes.end_time <= now()`). The end, not
  the start, is used so that a customer who arrives a little late can still show the QR code.
- `VALID`: otherwise.

No job updates rows: the status is computed on every read.

## Frontend

- `/history` (header link "Vé của tôi", UCS step 1): the list. Each item shows the movie, showtime,
  room, seats, booking code, number of tickets, total amount and a status badge (symbol + text, never
  colour alone). A1: "Bạn chưa có vé nào" with a link to the movies. A2: error message and "Thử lại".
- `/history/:bookingId` (`BookingDetailsPage`): the details with one QR e-ticket per seat (a Couple
  seat is one ticket). A cancelled booking shows the cancellation time and hides the QR codes. The QR
  code is up to 16 rem wide so a phone can scan it from another phone.
- Both routes need a Customer session; without one the user is sent to `/login?next=…` and comes back.
- `/tickets/:bookingId` stays the confirmation shown right after payment (UC08 step 9). Both pages
  share `TicketList`.

### Extension point for UC10 (after step 5)

`features/booking/bookingExtensions.tsx` exports `BOOKING_ACTIONS`, a list of React components rendered
after the details ("Booking details displayed"). UC10 (CH-120) registers `CancelBookingAction` there:
its "Hủy đơn vé" button and confirmation for a `VALID` booking, with the `reload` prop called after
the cancellation so UC09 shows the new state. See `docs/booking-cancellation-integration.md`.

## Database

No migration: everything is read from `bookings`, `tickets`, `seats`, `showtimes`, `movies`, `rooms`.

## Notes against the ticket and UCS v1.2

1. The ticket says "Valid / Used / Cancelled"; UCS 2.9 step 3 says "Valid, Cancelled or Past". The UCS
   is implemented. There is no check-in at the counter in v1.2 (UC25 is read-only), so nothing can mark a
   ticket as used. If "Used" must mean "scanned", it needs a column (for example `tickets.used_at`) and a
   scan use case, which would go through the migration rule first.
2. The list is not paged: a customer has few bookings and UCS 2.9 has no paging requirement. Add
   `limit` and a cursor if that changes.
3. The refund of a cancelled booking is recorded by UC10 and shown in the booking details.

## Tests

- `booking-status.test.ts` (no database): Valid, running showtime, Past at the exact end, Cancelled.
- `checkout.integration.test.ts` (needs `TEST_DATABASE_URL`): seat labels, derived status for Valid,
  Past and Cancelled bookings, newest first, `cancelledAt`, QR token format, and 404 for another
  customer's booking in every status.
- `checkout.routes.test.ts`: session and role guards, `/bookings/me` is not captured by
  `/bookings/:bookingId`, the user id of the query or a header is ignored.
