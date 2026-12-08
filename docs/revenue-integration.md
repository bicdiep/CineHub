# UC14 View Film Revenue (SCRUM-126)

Page: `/distributor/revenue`, for Active distributors.

## API

`GET /api/v1/distributor/revenue?from=YYYY-MM-DD&to=YYYY-MM-DD&movieId=&showtimeId=`

- All parameters are optional. `from` and `to` come together; without them the period is the current
  month.
- The distributor is the signed-in account. A film or showtime of another distributor gives zero
  values.
- `400 INVALID_PERIOD` when `from` is after `to`.
- The response holds `totals`, `byMovie`, `byDate`, `byShowtime`, `byTicketType` and the filter
  `options`. Money is a VND string.

## Aggregation rules (also for UC21)

- A ticket counts when both `tickets.status` and `bookings.status` are `VALID`. Held, expired,
  cancelled and refunded seats are excluded (SAD 4.4).
- A sale belongs to the day of `bookings.created_at` in `Asia/Ho_Chi_Minh`, not to the showtime day.
- Revenue is the sum of `tickets.unit_price`.

The query is `PgBookingSalesRead.getOwnedRevenue` in
`backend/src/modules/booking-ticketing/booking-sales.read.ts` (`IBookingSalesRead`); `getCinemaSales`
of UC21 belongs in the same class.
