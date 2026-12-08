# Showtime Requests Review Integration — SCRUM-137 / CH-119 (UC19)

## Scope & SAD v1.1 Architecture Mapping

Implements Administrator review of Distributor showtime requests (**UC19**) inside the existing
**Distributor Portal & Admin Management** module (`backend/src/modules/distributor-admin/`), aligned
with `SAD v1.1` (§4.0 Shared Types, §4.1.2 `Distributor.canUsePortal()`, §4.4 `ApprovalController` /
`ApprovalService` / `ApprovalPolicy` / `PgApprovalRepository`, and §4.5.4 `ISchedulingGateway`):

- **Zero new DB migrations** — uses existing tables `showtime_requests`, `movies`, `users`,
  `distributor_profiles`, `rooms`, `showtimes`, `system_settings`, `audit_log`, and `notifications`
  (`db/migrations/001`–`003`, `006`, `009`, `010`).
- **Component Ownership Boundary (`SAD §4.4` ↔ `§4.5`)**:
  - UC19 **only** updates `showtime_requests` (`PENDING -> ACCEPTED | REJECTED`) and inserts
    `audit_log` + `notifications` inside one atomic transaction.
  - UC19 **never** inserts/updates `showtimes` rows and **never** transitions `ACCEPTED -> SCHEDULED`
    (owned by Scheduling & Conflict Check, `SCRUM-127` / UC20).
  - Room availability (UC19 Step 5) and accepted-request handoff context (UC19 Step 8 / A4) are
    accessed through `IApprovalSchedulingGateway` (`scheduling-gateway.ts`), exposing **zero**
    `PoolClient` / `tx` parameters across the component boundary. `backend/src/app.ts` injects
    `scheduling.service` (`SchedulingService`) via
    `createDistributorAdminModule({ pool, accounts, posterStore, schedulingGateway: scheduling.service })`;
    `PgSchedulingReadGateway` remains available as the module default when `schedulingGateway` is
    omitted in standalone tests.

## HTTP API (mounted under `/api/v1`, `ADMIN` session cookie, CSRF on `PATCH`)

All routes enforce `Cache-Control: no-store`, `authenticate`, and `requireRole('ADMIN')`. `PATCH`
also enforces `requireCsrf` and global `originGuard`.

| Method & Path                                      | Query / Body                                                    | Success                                         | Error Codes                                                                                                                                                                                                              |
| :------------------------------------------------- | :-------------------------------------------------------------- | :---------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/admin/showtime-requests`              | `?status=PENDING\|ACCEPTED\|REJECTED\|SCHEDULED&page=1&size=20` | `200 { items, page, size, totalItems, counts }` | `400 VALIDATION_ERROR`, `401 SESSION_INVALID`, `403 FORBIDDEN`                                                                                                                                                           |
| `GET /api/v1/admin/showtime-requests/:id`          | Path param `:id` (`^[1-9]\d*$`)                                 | `200 { data: AdminShowtimeRequestDetail }`      | `400 VALIDATION_ERROR`, `401 SESSION_INVALID`, `403 FORBIDDEN`, `404 SHOWTIME_REQUEST_NOT_FOUND`                                                                                                                         |
| `PATCH /api/v1/admin/showtime-requests/:id/review` | `{ action: 'ACCEPT' \| 'REJECT', reason?: string \| null }`     | `200 { data: AdminShowtimeRequestItem }`        | `400 VALIDATION_ERROR`, `400 REJECTION_REASON_MANDATORY`, `401 SESSION_INVALID`, `403 FORBIDDEN/CSRF_INVALID/DISTRIBUTOR_NOT_ACTIVE`, `404 SHOWTIME_REQUEST_NOT_FOUND`, `409 ALREADY_REVIEWED`, `422 MOVIE_NOT_APPROVED` |
| `GET /api/v1/admin/showtime-requests/:id/handoff`  | Path param `:id` (`^[1-9]\d*$`)                                 | `200 { data: ShowtimeDraftContext }`            | `400 VALIDATION_ERROR`, `401 SESSION_INVALID`, `403 FORBIDDEN/DISTRIBUTOR_NOT_ACTIVE`, `404 SHOWTIME_REQUEST_NOT_FOUND`, `409 REQUEST_NOT_ACCEPTED`, `422 MOVIE_NOT_APPROVED`                                            |

### Locked DTO Shapes (`approval.types.ts`)

- **`AdminShowtimeRequestItem`**:
  `id`, `movieId`, `movieTitle`, `movieDurationMin`, `moviePosterUrl`, `movieStatus`,
  `distributorId`, `distributorName` (`COALESCE(dp.company_name, u.full_name)`), `distributorEmail`,
  `distributorStatus`, `distributorAccountStatus` (`'ACTIVE' | 'SUSPENDED' | 'BANNED'`),
  `distributorActive` (`users.status === 'ACTIVE' && distributor_profiles.approval_status === 'ACTIVE'`),
  `dateFrom` (`YYYY-MM-DD`), `dateTo` (`YYYY-MM-DD`), `preferredTimes: string[]`,
  `screeningsPerDay` (mapped from DB `showings_per_day`), `notes`, `status`, `rejectionReason`
  (mapped from DB `reject_reason`), `reviewedBy`, `reviewedByName`, `reviewedAt` (`+07:00` or `null`),
  `createdAt` (`+07:00`), `scheduledShowtimeCount` (active `SCHEDULED` showtimes linked by `request_id`).
  `Movie.releaseDate` is intentionally omitted per `SAD §4.4.1`.
- **`AdminShowtimeRequestDetail`**: extends `AdminShowtimeRequestItem` with:
  - `cleaningMinutesDefault: number` (`system_settings['cleaning_minutes']`, fallback `15`)
  - `roomAvailability: RoomAvailabilityView[]` — every `ACTIVE` room with `SCHEDULED` showtimes
    overlapping `[dateFrom 00:00+07:00, (dateTo + 1) 00:00+07:00)` (computed in 2 SQL queries total
    with window `ROW_NUMBER`/`COUNT`, capped at 200 slots/room with `totalSlotsInRange` and
    `truncated: boolean`; each slot exposes `showtimeId`, `movieId`, `movieTitle`, `startTime`,
    `filmEndTime`, `occupiedUntil`, `cleaningMinutes`)
  - `scheduledShowtimes: LinkedShowtimeItem[]` — showtimes linked via `showtimes.request_id`
- **`ShowtimeDraftContext`**:
  `requestId`, `movieId`, `movieTitle`, `movieDurationMin`, `moviePosterUrl`, `distributorId`,
  `distributorName`, `dateFrom`, `dateTo`, `preferredTimes`, `screeningsPerDay`, `notes`,
  `status: 'ACCEPTED'`, `reviewedBy`, `reviewedByName`, `reviewedAt`, `cleaningMinutesDefault`,
  `roomAvailability`, `scheduledShowtimes`.

## Handoff Contracts for Downstream Tickets

### 1. Distributor Showtime Request Submission & Tracking (`SCRUM-133` — UC12 / UC13)

- `showtime_requests.preferred_times` (`TEXT`, nullable) is parsed defensively by
  `parsePreferredTimes`:
  - Recommended storage format from UC12: JSON string array such as `'["18:00","20:30"]'` or `NULL`.
  - Also safely parses comma/semicolon/newline-separated strings, JSON strings, plain text, and
    treats `''` / `'[]'` / `'{}'` / `'null'` as `[]` with first-seen deduplication.
- `showtime_requests.date_from` and `date_to` are selected as `::text` (`YYYY-MM-DD`) to prevent
  timezone shifts in `node-postgres`.
- On review decision, UC19 writes `notifications` (`entity_type = 'SHOWTIME_REQUEST'`,
  `entity_id = requestId`, `type = 'SHOWTIME_REQUEST_ACCEPTED' | 'SHOWTIME_REQUEST_REJECTED'`)
  with Vietnamese text containing the movie title, `DD/MM/YYYY` range, and `reject_reason` on reject,
  ready for UC13 status tracking.

### 2. Scheduling & Conflict Check (`SCRUM-127` — UC20 / UC27)

- **Frontend handoff route**: `ADMIN_SCHEDULE_PATH = '/admin/showtimes'` (`?requestId=:id`).
  Until `SCRUM-127` claims `/admin/showtimes` in `frontend/src/app/App.tsx`, `AdminPortalPage`
  renders `ShowtimeScheduleHandoffPanel` on both `/admin/showtimes` and `/admin/schedule`, calling
  `GET /api/v1/admin/showtime-requests/:id/handoff`.
- **Backend gateway swap (wired)**: `SchedulingService` realizes `IApprovalSchedulingGateway`
  (`findRoomAvailability`, `findAllActiveRoomsAvailability`, `handoffAcceptedRequest`) and is
  injected into `createDistributorAdminModule({ pool, accounts, posterStore, schedulingGateway: scheduling.service })`
  in `backend/src/app.ts`.
- **State transition ownership**: UC20 (`createShowtimeBatch`) owns creating `showtimes` rows with
  `request_id = :requestId` and transitioning `showtime_requests.status` from `ACCEPTED` to
  `SCHEDULED` once scheduled.

## Key Invariants (UCS v1.2 UC19)

- **Listing & Visibility (UC19 A3)**: `GET /admin/showtime-requests` includes requests even if the
  linked movie is no longer `APPROVED` or the distributor is no longer active so Admin can see the
  warning and reject stuck `PENDING` requests. Ordering is FIFO (`created_at ASC, id ASC`) for
  `PENDING` and newest decision first (`reviewed_at DESC NULLS LAST, created_at DESC, id DESC`) for
  `ACCEPTED`, `SCHEDULED`, and `REJECTED`.
- **Concurrency & Locking**: `PATCH /review` locks `FOR UPDATE OF sr FOR SHARE OF m, u` (never
  outer-joined `distributor_profiles`) and guards `UPDATE ... WHERE id = $1 AND status = 'PENDING'`,
  returning `409 ALREADY_REVIEWED` on duplicate or concurrent reviews.
- **Accept vs Reject Preconditions**:
  - `ACCEPT` requires `movie.status === 'APPROVED'` (`422 MOVIE_NOT_APPROVED`) and both
    `users.status === 'ACTIVE'` and `distributor_profiles.approval_status === 'ACTIVE'`
    (`403 DISTRIBUTOR_NOT_ACTIVE`, per `SAD §4.1.2`).
  - `REJECT` requires a non-empty trimmed `reason` (`400 REJECTION_REASON_MANDATORY`, max 2000 chars)
    and is permitted on `PENDING` requests even when the movie/distributor is no longer active.

## Local QA Seed Snippet (Optional, Before SCRUM-133 Merges)

Run after applying migrations `001`–`010` and `database/seeds/demo.mjs`:

```sql
INSERT INTO showtime_requests (
  movie_id,
  date_from,
  date_to,
  preferred_times,
  showings_per_day,
  notes,
  status
)
SELECT
  m.id,
  CURRENT_DATE + 2,
  CURRENT_DATE + 6,
  '["18:00","20:30"]',
  3,
  'Ưu tiên khung giờ tối cuối tuần.',
  'PENDING'
FROM movies m
WHERE m.status = 'APPROVED'
ORDER BY m.id ASC
LIMIT 1;
```
