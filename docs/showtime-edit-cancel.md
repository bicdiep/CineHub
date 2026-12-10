# Edit or cancel showtimes — SCRUM-146 / CH-128

Implements UCS v1.2 UC26 (basic flow and A1–A5), including the UC27 conflict policy from
SCRUM-127. Admins use **Sửa suất** / **Hủy suất** in `/admin/showtimes`. The existing date/room
controls and the film filter select the schedule. The change form loads current values from the
server; cancelling requires a reason and an explicit confirmation. Cancelled screenings remain in
the expandable admin history and disappear from the public catalogue.

## HTTP contract

All paths below are under `/api/v1`, require an authenticated ADMIN, and return
`Cache-Control: no-store`. PATCH and POST also require the existing CSRF token and Origin guard.
IDs remain BIGINT strings. The actor comes exclusively from the authenticated session.

| Method / path                      | Body / response                                                                                 |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| GET `/admin/showtimes/:id`         | `{ data: { showtime, held, sold, canModify } }`; `showtime.version` is an opaque revision token |
| PATCH `/admin/showtimes/:id`       | `{ movieId, roomId, startTime, expectedVersion }`                                               |
| POST `/admin/showtimes/:id/cancel` | `{ reason, expectedVersion }`; trimmed reason, 1–1000 characters                                |

Successful mutations return `{ data: { showtime } }`. `startTime` requires an explicit timezone;
the UI sends `+07:00`. Unknown properties, invalid dates and missing versions are rejected with
400 `VALIDATION_ERROR`. The version must be the one obtained when opening the form, rather than
a new token silently fetched before saving.

- 404 `SHOWTIME_NOT_FOUND`: screening no longer exists.
- 409 `SHOWTIME_CHANGED`: revision changed or screening was cancelled. The open draft is
  invalidated and the room schedule is refreshed; close/reopen the form to load current data.
- 409 `SHOWTIME_STARTED`: the original screening has started, even if the proposed time is later.
- 409 `SHOWTIME_HAS_SEATS`: includes `held` and `sold` counts. Live held or sold seats block both
  edit and cancel; a valid ticket is also checked as protection against inconsistent legacy data.
- 409 `SHOWTIME_EDIT_REJECTED`: includes `result` with UC27 status, conflicting screenings and up
  to three free starts. No change, audit or notification is saved.
- 400 `REQUEST_DRAFT_MISMATCH`: a linked screening must keep the request's movie and date range.
- Existing `ROOM_HAS_NO_SEATS`, `SCHEDULE_CHANGED`, cleaning-setting, auth and CSRF errors retain
  their scheduling semantics. Messages shown by the UI are Vietnamese.

## Atomicity, inventory and linked requests

Mutation locks follow active Admin → old/new rooms in numeric order → linked request → showtime
FOR UPDATE → holds in ID order → inventory in seat ID order. Room locks serialize with UC17 and
UC20. The exclusive showtime lock serializes against UC07/UC08's shared showtime locks, so a
customer cannot obtain a new hold between the seat check and a committed edit/cancellation.
The wall clock is sampled after locks; expired holds are released only in the successful mutation
transaction. A failed change leaves the original screening, purchases and inventory untouched.

An edit checks other scheduled screenings while excluding itself, including cleaning and midnight
overlap. The new end uses the approved movie's duration and the current cleaning setting. An edit
within the same room retains its existing layout/inventory snapshot. Moving rooms replaces the
empty inventory with available, active, unblocked seats from the destination's current layout;
an empty destination rolls back. Cancellation retains the screening and available inventory with
reason, actor and cancellation time. No refund or purchase cancellation is performed.

Every actual edit/cancellation writes an audit containing old/new values, actor and time. For a
linked request, a successful edit notifies its Distributor and reconciles fulfilment **per Vietnam
calendar day**. If a day becomes incomplete, the request returns to ACCEPTED. Cancellation always
returns the linked request to ACCEPTED and notifies the Distributor, as required by UC26 A1.
An unchanged edit is a no-op without duplicate audit/notification. These writes commit together;
an injected notification failure rolls everything back. PostgreSQL's exclusion constraint and the
existing bounded transaction retry remain the final protection against conflicting legacy writers.

No migration or new dependency is needed. This change does not wire the separate PR #44 gateway
into `app.ts` or alter the UC19 approval workflow.

## Verification and manual checks

Use a dedicated test PostgreSQL database, never a shared demo database, for automated integration
tests: each suite creates and removes only its own random schema using the real migrations.

```powershell
$env:TEST_DATABASE_URL = '<dedicated PostgreSQL test URL>'
npx tsx --test --test-concurrency=4 "backend/src/**/*.test.ts"
npm run lint
npm run typecheck
npm run build
```

The reduced test concurrency is useful on memory-constrained Windows hosts; it does not disable
the concurrency scenarios inside the UC26 integration suite. No test logs or database credentials
belong in Git.

Manual review, on disposable test data:

1. Open an upcoming empty screening. Edit time; verify recalculated film end/cleaning, confirmation,
   admin list and the refreshed public catalogue.
2. Edit into another screening's occupied interval: see its film/time plus suggestions, with the
   original unchanged. Retry at an exact cleaning boundary and confirm it is accepted.
3. Move to another active room. Check the destination inventory and layout; time-only changes must
   preserve the old layout after a room-layout revision.
4. With live HELD seats, then SOLD seats, verify edit and cancellation are blocked with counts.
   Verify past originals and invalid new data are blocked as well.
5. Open the same screening in two Admin tabs. Save/cancel in one, then save the stale form in the
   other: it must reject and refresh, without overwriting the first result.
6. Cancel an empty screening with a reason. Verify admin history, public removal, audit and, for a
   linked request, ACCEPTED plus exactly one Distributor notification.
7. For linked edits, verify a rejected conflict creates no notification, and a successful edit
   creates one. Moving across dates must not mark a request complete using only its total count.
8. Inspect keyboard focus, Vietnamese validation/auth errors, and the form at 360px width.

The automated suite maps TC-UC26-01–08 from Khang's SCRUM-131 source and adds real PostgreSQL
rollback, concurrent Admin/UC20/booking locks, revision, expired-hold and layout checks.

## Review follow-up: error handling and cancellation reachability

- The shared HTTP client defines ApiError.details as an empty object by default and stores the
  complete HTTP error body there. ApiError.message is the code, not a translated server message.
  schedulingErrorHandler serializes SchedulingError.message into error.message alongside details.
  The form also uses a nullish details fallback, always renders held/sold counts for A2, invalidates
  stale forms and refreshes the schedule for A2/A3/A5. A missing version now shows an explicit
  close/reopen warning instead of silently returning. Frontend regression tests run with npm test.
- showtimeSelect selects status and version; mapShowtime spreads the complete row before formatting
  dates, preserving both fields. TC-UC26-03 asserts these fields after cancellation.
- PgCatalogRepository.listUpcomingShowtimes (UC06) filters s.status = 'SCHEDULED'. Its public movie
  availability query uses the same filter. The cancelled row remains for admin history only.
- SeatHoldingService.getSeatMap returns bookable=false for cancelled showtimes. createHold checks
  status after resource locks and returns 409 SHOWTIME_UNAVAILABLE even for a pre-opened page or
  direct request. validateAndLockForCheckout and convertHoldToBooking check it again; checkout
  settlement also refuses success for an unavailable showtime. No cancelled screening can be paid.
- PgSchedulingRepository.occupied filters sh.status = 'SCHEDULED'. Migration 003_cinema_scheduling.sql
  defines the exclusion constraint with WHERE (status = 'SCHEDULED'); schema.sql matches it.
  TC-UC26-03 uses actual migrations, cancels a screening, checks public absence/non-bookable seat
  map/direct hold rejection, then creates a new screening at exactly the released room/time.
  No migration or backend production behavior change is needed for these existing guards.
