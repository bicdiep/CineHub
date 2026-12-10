# Showtime Scheduling — SCRUM-127 / CH-109

Implements UCS v1.2 UC20 / UC27 and SAD v1.1 §4.5: create screenings for an approved movie in an
active room, individually or as an all-or-none batch. A conflict response lists persisted clashes,
conflicting zero-based draft indexes, and up to three nearest free starts. The Admin can remove or
replace failed drafts before confirming again.

## Frontend and UC19 handoff

- Direct screen: `/admin/showtimes`.
- Accepted-request screen: `/admin/showtimes?requestId=:id` (the route agreed with SCRUM-137).
- Loads accepted context, preselects the movie, date range and valid preferred times, and displays
  the requested screenings/day and existing linked screenings. The Admin selects the room and
  confirms concrete drafts. Opening a handoff never creates screenings.
- Daily repeat patterns, including multiple `HH:mm` values/day, expand into explicit `+07:00`
  timestamps. Dates/times display in Vietnamese and `Asia/Ho_Chi_Minh`.
- Draft previews show film end and occupied-until, including cleaning. These values are estimates;
  the backend recalculates from locked current data at save time.
- The route has the existing Admin session guard; backend authentication, role and CSRF checks are
  enforced independently.

SCRUM-137 is not merged into the base `main` used here. This PR provides its own accepted-context
read endpoint and a structurally compatible three-operation read gateway on `SchedulingService`:
`findRoomAvailability`, `findAllActiveRoomsAvailability`, `handoffAcceptedRequest`. At integration,
pass `scheduling.service` to `createDistributorAdminModule({ pool, accounts, schedulingGateway })`
once that dependency-injection option lands. Its existing UC19 `/handoff` endpoint can continue
to use the same service; do not register a duplicate UC19 route.

UC19 owns `PENDING -> ACCEPTED | REJECTED`. UC20 owns `ACCEPTED -> SCHEDULED`: each linked draft must
match the request's movie and Vietnam date range. Count active linked screenings **per calendar
day**, rather than just comparing a total. Until every requested day reaches `showings_per_day`,
the request stays ACCEPTED. Completion updates status and inserts one distributor notification and
audit entry in the creating transaction. A failure in any of these writes rolls back everything.
The notification is persisted for the existing consumer; this PR adds no external delivery channel.

## HTTP API

Mounted under `/api/v1`, all routes require an ADMIN session and return `Cache-Control: no-store`.
POST routes also require `X-CSRF-Token` and the app's global Origin guard.

| Method / route                       | Input                                   | Output                                                                                                                                           |
| ------------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET `/admin/showtimes`               | `dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD` | `{ data: { movies, rooms, showtimes, cleaningMinutesDefault, serverTime } }`                                                                     |
| GET `/admin/scheduling/requests/:id` | Accepted request ID                     | `{ data: ShowtimeDraftContext }`, compatible with SCRUM-137's DTO                                                                                |
| POST `/admin/showtimes/check`        | `{ candidate, excludedId?: string       | null }`                                                                                                                                          | `{ data: ConflictCheckResult }`; read-only, never reserves a room |
| POST `/admin/showtimes`              | `{ drafts: ShowtimeDraft[] }`           | 201 `{ data: BatchScheduleResult }` on creation; 409 `{ data, error: { code: 'SCHEDULE_REJECTED', message, result: data } }` on domain rejection |

```json
{
  "drafts": [
    { "movieId": "1", "roomId": "2", "startTime": "2027-01-31T10:00:00+07:00", "requestId": "3" },
    { "movieId": "1", "roomId": "2", "startTime": "2027-02-01T10:00:00+07:00", "requestId": "3" }
  ]
}
```

IDs remain BIGINT strings. `requestId` is optional for direct scheduling. Each batch contains
1–366 concrete drafts (an operational payload limit). Unknown fields, invalid dates/IDs and
timestamps without an explicit timezone are rejected. `createdBy` comes only from the session.

Conflict statuses: `NO_CONFLICT`, `CONFLICT`, `ROOM_NOT_AVAILABLE`, `FILM_NOT_AVAILABLE`,
`INVALID_TIME`. Top-level errors include `VALIDATION_ERROR` (400), `FORBIDDEN` (403),
`SHOWTIME_REQUEST_NOT_FOUND` (404), `REQUEST_NOT_ACCEPTED` / `ROOM_HAS_NO_SEATS` /
`SCHEDULE_CHANGED` (409), `REQUEST_DRAFT_MISMATCH` (400), and invalid cleaning configuration (503).
Auth/CSRF use existing Accounts error codes. A successful preview is advisory: POST always checks
again inside its own transaction.

## Atomicity and room-layout compatibility

1. Lock and recheck the active Admin; lock affected rooms in numeric order (the same room rows UC17
   locks); lock linked requests in numeric order; share-lock movie/distributor eligibility and the
   cleaning setting.
2. Sample `clock_timestamp()` **after** the locks and reject started screenings.
3. Compare all candidate intervals against scheduled persisted intervals (stored end/cleaning
   snapshots) and against siblings in the same room. Half-open `[start, occupiedUntil)` intervals
   permit an exact cleaning boundary and correctly span midnight. Ignore cancelled screenings.
4. If any candidate fails, return all failures with zero writes. Otherwise insert all showtimes,
   `layout_id` snapshots, AVAILABLE inventory for unblocked active seats in the current revision,
   audit records and request completion/notification records; commit together.
5. PostgreSQL's GiST exclusion constraint prevents overlaps from legacy writers too. Deadlock,
   serialization or exclusion races retry the whole transaction up to twice, then return a
   retryable `SCHEDULE_CHANGED` response.

No new migration or dependency. Existing screenings keep their layout and cleaning snapshots.
UC26 edits/cancellation are documented in [SCRUM-146](showtime-edit-cancel.md). Automatic re-layout
of existing screenings, UC19 review actions and UC12 request submission are separate work items.

## Validation and reviewer steps

Run the existing checks after `npm ci`. Use a dedicated, explicitly named test PostgreSQL database:

```powershell
$env:TEST_DATABASE_URL = '<dedicated PostgreSQL test URL>'
npm test
npm run lint
npm run format:check
npm run typecheck
npm run build
```

The new integration suite creates a random isolated schema and applies the **actual** ordered
001–010 migrations; it removes only that schema on completion. Tests cover the cleaning boundary,
midnight, cancelled rows, sibling conflicts, recurring all-or-none saves, two concurrent Admins,
inventory/layout snapshots, partial request completion, and rollback when notification writing
fails. HTTP tests cover Admin RBAC, CSRF, strict validation and conflict response details.

For a manual check on an isolated demo database with the standard seed:

1. Sign in as Admin and open `/admin/showtimes`. Select an approved film, active room and future day.
2. Add one free slot; confirm. It appears in the room schedule and public movie showtimes, with
   available seat inventory.
3. Add a recurring series whose one date overlaps a stored screening (including its cleaning
   period). Confirm: no draft is saved; all conflicts and suggested free starts are shown.
4. Try two same-room drafts that overlap each other. Both input positions must be identified.
5. Open the screen with an ACCEPTED `requestId`. Create fewer than the required days, verify
   ACCEPTED; fulfill the remaining days, verify SCHEDULED and the notification/audit in read-only DB.
6. Review the integration tests for simultaneous saves and injected failures; a manual double-click
   is not evidence of a controlled concurrency test.

Local validation on 7 December 2026: PostgreSQL 18.7, Node.js 25.8.1; 369/369 repository tests passed,
with no skips. Browser smoke: a two-day conflicting request was rejected with both clashes and
suggestions; replacing it with 10:00 slots created two screenings and completed its request.
