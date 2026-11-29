# Rooms & Seat Maps Integration Guide (`UC17` / `SCRUM-122`)

This document describes the database revision contract, REST endpoints, and internal module interfaces added in `SCRUM-122` (`CH-104: Manage Rooms & Seat Maps`) so downstream Sprint 5 tasks (`SCRUM-127` Showtime Scheduling `UC20/UC27`, `SCRUM-136` Seat Pricing `UC18`, and `SCRUM-132` QA Test Cases `TC-UC17`) integrate without breaking existing showtimes or bookings.

## 1. Layout Revision Invariant (`009_room_layout_revisions.sql`)

To guarantee the `UC17` acceptance criterion **"a new layout revision does not change existing showtimes"** while preserving foreign-key integrity on `tickets.seat_id` and `seat_hold_items.seat_id`:

1. **`room_seat_layouts`** stores immutable layout snapshots per room (`id`, `room_id`, `version`, `grid_rows`, `grid_cols`, `is_current`, `created_by`, `created_at`). Partial unique index `ux_room_seat_layouts_current` enforces at most one `is_current = TRUE` layout per room.
2. **`seats.layout_id`** links each physical seat row to its `room_seat_layouts.id`.
   - Current layout seats have `is_active = TRUE`.
   - Archived layout revision seats remain in `seats` with `is_active = FALSE` so existing showtimes, holds, and issued tickets retain valid foreign keys and exact historical coordinates.
   - Table-wide unique constraints from `003_cinema_scheduling.sql` are replaced by partial unique indexes (`ux_seats_active_label`, `ux_seats_active_grid`, `ux_seats_layout_label`, `ux_seats_layout_grid`).
3. **`showtimes.layout_id`** pins each showtime to the room layout snapshot active when that showtime was scheduled.
   - `SeatHoldingService.getSeatMap`, `SeatHoldingService.createHold`, and `CatalogRepository.listUpcomingShowtimes` resolve grid dimensions, seat inventory, and available capacity via `showtimes.layout_id` (falling back to `seats.is_active = TRUE` only when `showtimes.layout_id IS NULL`).

### Integration Rule for `SCRUM-127` (`UC20` / `UC27` Showtime Scheduling)

When inserting a new row into `showtimes` for `room_id`:

- Lock the room row first (`SELECT status FROM rooms WHERE id = $1 FOR SHARE`) inside the showtime-creation transaction before checking `status = 'ACTIVE'` and reading the current layout. Because `RoomAdminService.updateRoom` / `deactivateRoom` lock `rooms FOR UPDATE` before locking `showtimes (ORDER BY id FOR NO KEY UPDATE)`, this serializes cleanly with concurrent room deactivation or layout revisions with zero lock-upgrade deadlocks.
- Reject scheduling if `rooms.status <> 'ACTIVE'`.
- Populate `showtimes.layout_id` from the room's current layout:
  ```sql
  SELECT id FROM room_seat_layouts WHERE room_id = $1 AND is_current = TRUE
  ```
  (or call `roomAdmin.cinemaSetupQuery.getCurrentRoomLayout(roomId)` inside `backend/src/modules/distributor-admin/room-admin.module.ts`).
- `database/seeds/demo.sql` is updated to match `009_room_layout_revisions.sql` (`ON CONFLICT (room_id, row_label, seat_number) WHERE is_active DO NOTHING`, plus `layout_id` on seeded `seats` and `showtimes`).

## 2. Admin REST Endpoints (`/api/v1/admin/rooms`)

All endpoints require an authenticated `ADMIN` session cookie; state-changing requests (`POST`, `PUT`, `PATCH`) also enforce `X-CSRF-Token`.

| Method & Path                              | Purpose                                                                                             | Key Status & Error Codes                                                                                                                 |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/admin/rooms`                  | List rooms with optional `status=ALL\|ACTIVE\|INACTIVE`, `screenType=ALL\|2D\|3D\|IMAX`, `q=<name>` | `200 OK`                                                                                                                                 |
| `GET /api/v1/admin/rooms/:id`              | Fetch room detail, active seat matrix, upcoming showtimes, protected seats, and layout history      | `200 OK`, `404 ROOM_NOT_FOUND`                                                                                                           |
| `POST /api/v1/admin/rooms`                 | Create room + initial `v1` seat layout                                                              | `201 Created`, `400 EMPTY_SEAT_MAP \| DUPLICATE_SEAT_LABEL \| SEAT_GRID_OVERLAP \| SEAT_OUT_OF_BOUNDS`, `409 ROOM_NAME_EXISTS`           |
| `PUT /api/v1/admin/rooms/:id`              | Edit room metadata and/or seat layout (`UC17 A1` & `A2`)                                            | `200 OK`, `409 ROOM_NAME_EXISTS \| ROOM_HAS_PROTECTED_SEATS \| ROOM_HAS_UPCOMING_SHOWTIMES` (includes `affectedShowtimes` in error body) |
| `PATCH /api/v1/admin/rooms/:id/deactivate` | Soft-deactivate room (`UC17 A3` — never hard-deleted)                                               | `200 OK`, `409 ROOM_HAS_UPCOMING_SHOWTIMES` (includes `affectedShowtimes`)                                                               |
| `PATCH /api/v1/admin/rooms/:id/activate`   | Re-activate an `INACTIVE` room                                                                      | `200 OK`, `404 ROOM_NOT_FOUND`                                                                                                           |

### Supported Request Payload Shapes (`POST` / `PUT`)

`normalizeRoomUpsertInput` accepts both the explicit frontend editor payload and the `api-specification.md` shorthand payload:

1. **Explicit grid payload** (used by `SeatLayoutEditor.tsx`):
   ```json
   {
     "name": "Phòng 01 - IMAX",
     "screenType": "IMAX",
     "status": "ACTIVE",
     "gridRows": 4,
     "gridCols": 8,
     "seats": [
       {
         "rowLabel": "A",
         "seatNumber": 1,
         "label": "A1",
         "seatType": "STANDARD",
         "gridRow": 1,
         "gridCol": 1,
         "colSpan": 1,
         "isBlocked": false
       },
       {
         "rowLabel": "D",
         "seatNumber": 1,
         "label": "D1",
         "seatType": "COUPLE",
         "gridRow": 4,
         "gridCol": 1,
         "colSpan": 2,
         "isBlocked": false
       }
     ]
   }
   ```
2. **`api-specification.md` shorthand payload**:
   ```json
   {
     "name": "Room 1",
     "screenType": "2D",
     "rows": 8,
     "columns": 12,
     "seats": [{ "label": "A1", "row": "A", "column": 1, "seatType": "STANDARD" }],
     "blockedOrAisles": ["E1", "E2"]
   }
   ```

## 3. Couple Seat & Guard Rules

- **Couple Seat Unit (`Vision F3.3/F3.5`)**: Stored as **1 row** in `seats` with `seat_type_id` = `COUPLE` and `col_span = 2` (occupying `grid_col` and `grid_col + 1`). Counts as **1 bookable seat unit** and **1 ticket**.
- **Protected Seats Guard (`UC17 A2` / `SAD §4.3 IBookingSeatGuard`)**: Any seat on an upcoming `SCHEDULED` showtime (`start_time > NOW()`) that has an `ISSUED` ticket or an unexpired `HELD` hold cannot be deleted, moved (`gridRow`/`gridCol`), re-typed (`seatType`/`colSpan`), relabeled, or marked `isBlocked = true`. Attempting to alter a protected seat returns `409 ROOM_HAS_PROTECTED_SEATS` with `affectedShowtimes`.
- **Deactivation Guard (`UC17 A3`)**: Rooms are never hard-deleted; `PATCH /api/v1/admin/rooms/:id/deactivate` (or `PUT` with `status: "INACTIVE"`) returns `409 ROOM_HAS_UPCOMING_SHOWTIMES` with `affectedShowtimes` whenever upcoming `SCHEDULED` showtimes exist.
