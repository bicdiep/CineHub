# CineHub demo seed (SCRUM-84 / CH-67)

Run from the repository root with Node.js 24 after `npm ci`, on a database that already has the
schema (`db/migrations/schema.sql`). The seed makes no schema changes and needs no running API.

| Command                                                     | Result                         |
| ----------------------------------------------------------- | ------------------------------ |
| `node --env-file=.env database/seeds/demo.mjs --admin-only` | Only the Administrator account |
| `node --env-file=.env database/seeds/demo.mjs`              | The full demo data set (below) |

Environment (in `.env` or the terminal):

| Variable                                    | Meaning                                                                     |
| ------------------------------------------- | --------------------------------------------------------------------------- |
| `DATABASE_URL`                              | The database to fill                                                        |
| `CINEHUB_ALLOW_DEMO_SEED=1`                 | Required; the seed also refuses `NODE_ENV=production`                       |
| `CINEHUB_DEMO_PASSWORD`                     | Password of every seeded account, 8+ characters; stored only as bcrypt hash |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Optional; used to put the film posters in the Storage bucket (see below)    |
| `SUPABASE_POSTER_BUCKET`                    | Optional, default `posters`                                                 |

Keep the password outside Git and send it to the team privately. A rerun never changes the
password of an account that already exists.

## Accounts

All in the domain `@scrum84.example.test`:

| Account                     | Role        | State                                               |
| --------------------------- | ----------- | --------------------------------------------------- |
| `admin`                     | ADMIN       | Created by `--admin-only` and by the full run       |
| `customer-a` … `customer-f` | CUSTOMER    | Have bought tickets; a and b have genre preferences |
| `distributor`               | DISTRIBUTOR | ACTIVE, owns every film                             |
| `distributor-pending`       | DISTRIBUTOR | PENDING_APPROVAL (to test UC15 approve)             |
| `distributor-rejected`      | DISTRIBUTOR | REJECTED with a reason                              |

## Films

Twelve films from Rapchieuphim (`movies-source.json`: title, duration, genres, age rating, synopsis,
trailer and source page). Films are matched by title, so a rerun updates rather than duplicates.

| Status                | Films                                                                           |
| --------------------- | ------------------------------------------------------------------------------- |
| APPROVED, Now Showing | Ebenezer, Thám Tử Siêu Mông, Dune, Godzilla Trừ Không, Wildwood                 |
| APPROVED, Coming Soon | Đấu Trường Sinh Tử, Amrum, Mẹ Mìn                                               |
| PENDING               | Phi Vụ Bông Tuyết Vàng, Pororo (each sends a notification to the admin)         |
| REJECTED              | Đơn Hàng Ma Ám (reason: missing trailer; the distributor can edit and resubmit) |
| DRAFT                 | Kỷ Băng Hà: Điểm Bùng Nổ                                                        |

Now Showing films get a release date at least eight days before the seed date and Coming Soon
films at least eight days after it, so the catalogue groups them the same on any day.

## Rooms, showtimes and bookings

Two rooms, Demo R1 and Demo R2, each with 15 bookable units: A1–A6 Standard, B1–B6 VIP, C1–C3
Couple (each two columns wide). Default prices are 90,000 / 120,000 / 200,000; current prices
already set in the database are kept.

There is one screening per room each day from **seven days before to seven days after** the seed
date (R1 at 14:00, R2 at 18:30, `Asia/Ho_Chi_Minh`), rotating over the Now Showing films. A slot
that would overlap an existing screening is skipped.

Each new screening already has bookings, so revenue and booking history can be tested without
buying tickets first: three bookings on a past screening, one or two on a future one, spread over
the six customers, with one to three seats each. Each booking goes through the real chain: hold
(converted), tickets with a QR code, seats SOLD, simulated payment SUCCESS. About one screening in
seven has a booking that was cancelled in time, with its seats released and a refund COMPLETED.

A rerun on the same day adds nothing. A rerun on a later day adds the new days and keeps history.

## Posters

`movies.poster_path` holds a public URL for every seeded film:

1. If `SUPABASE_URL` is set and the file `poster_file` is in the public bucket, its bucket URL.
2. Otherwise, if `SUPABASE_SERVICE_ROLE_KEY` is also set, the seed copies the image from
   `poster_source` to the bucket and uses the bucket URL.
3. Otherwise the Rapchieuphim image URL itself.

A poster that a distributor uploaded through the application (`/api/v1/posters/...`) is never
overwritten. The bucket is not part of the database: resetting the tables keeps its files.

## Build-2 fixtures — SCRUM-152 / CH-134

Use the same seed runner with an explicit mode on a **separate migrated test project/database**:

```powershell
node --env-file=.env database/seeds/demo.mjs --build-2
```

The normal demo command and `--admin-only` remain available. Do not combine `--build-2` with
`--admin-only`. The existing `CINEHUB_ALLOW_DEMO_SEED=1`, non-production and password guards still
apply. Passwords/service keys stay in the local environment; they are not part of the seed files.
The same Supabase setup in `docs/supabase-setup.md` can be used for a fresh personal test project.
Running this seed is not a database reset and must not be used to repair a shared test database.

Build-2 first runs the base seed, then `build2.sql` **in the same transaction**:

| Fixture              | How to identify / use it                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Distributors         | Existing `distributor`, `distributor-pending`, `distributor-rejected` accounts: ACTIVE / PENDING_APPROVAL / REJECTED profiles (UC15)                                                                      |
| Films                | Existing 12 source films cover APPROVED, DRAFT, PENDING and REJECTED (UC11/13/16); Now Showing and Coming Soon remain distinct                                                                            |
| Rooms/layouts        | Demo R1 (2D) and Demo R2 (IMAX) stay active; Demo R3 (3D) starts inactive, has Standard/VIP/Couple seats, and blocked C3 (UC17)                                                                           |
| Rolling schedule     | Base purchased screenings extend through the next **14 Vietnam calendar days**, retaining the previous seven days for reports                                                                             |
| Requests             | Four fixtures, with `audit_log.new_value.seedKey = SCRUM-152/request/{pending,accepted,rejected,scheduled}`; dates are relative to the first seed date                                                    |
| Scheduled request    | One 07:00 Demo R1 screening on each of two requested days; all are linked by `request_id`. Completion is true per day, not just by total count (UC19/20/27)                                               |
| Empty screenings     | 10:00 Demo R2 on each of the next 14 days, with AVAILABLE inventory and no purchases. Use for scheduling changes/cancellation when UC26 is integrated                                                     |
| Held screening       | Demo R2 at 14:00 tomorrow: one ACTIVE hold lasting 10 minutes from its first creation. A same-day rerun does not renew it; after expiry, create a fresh hold through UC07 when testing held-seat blocking |
| Cancellation history | Cancelled Demo R2 screening at 10:00 tomorrow, with reason, actor and timestamp; it does not block the coincident scheduled fixture                                                                       |
| Bookings/revenue     | The base hold → booking → tickets → payment chain includes future VALID, past PAST and CANCELLED/refunded purchases across six customers (UC09/14/21/25)                                                  |

**“Used” in the task means the existing derived `PAST` display state**, not a third database status.
`bookings.status` and `tickets.status` remain VALID/CANCELLED; `booking-status.ts` derives PAST
from the showtime's end. No `USED` enum, new column, migration or ticket-scanning behavior is added.
Revenue checks must exclude CANCELLED tickets as the current reporting contract requires; the
matching successful payment and completed refund remain historical records.

For request workflows: accept the pending fixture to test UC19, open the accepted fixture through
Schedule now to test UC20, inspect the rejected reason, and use the linked scheduled fixture to
test tracking/change/cancellation. UC26 requires SCRUM-146; seed data alone does not enable that UI.
UC21/25 screens require SCRUM-140. These application dependencies are not included in the seed PR.

### Reruns and preservation

- A same-day rerun adds no duplicate records, does not replace account password hashes, and does
  not reset reviewed requests, edited fixture times, cancellations or purchase history.
- `audit_log.new_value.seedKey` identifies build-2 fixtures even if their notes/time/status change.
  Do not delete seed audit markers if you need the preservation guarantee on subsequent runs.
- The base demo's existing room/layout checks still reject incompatible edits rather than
  overwriting the tester's layout. Later-day runs extend the rolling showtime horizon, retaining
  history. Request dates stay at their original values; use a fresh project when you need to
  restart those request scenarios after their dates have passed.
- Both stages share the original advisory transaction lock; concurrent runs serialize. An
  occupied fixture slot produces an explicit error and rolls back all database writes from that
  run. It never silently marks an incomplete request SCHEDULED or removes the conflicting slot.
- Poster copying, if configured, happens before the SQL transaction as in SCRUM-186. A database
  rollback does not undo Storage uploads; SQL tests disable external Storage/network access.

### Verification

Run the read-only queries in `database/seeds/verify-build2.sql` after seeding. They show status
coverage, room layouts, 14-day coverage, booking display states, revenue totals and fixture IDs.
The final overlap and missing-request-day queries must return no rows. On a fresh project, each
active room must cover 14 future dates. Record the local seed date with any reported counts: the
number of tickets/bookings varies with that date and the base seed's rotation.

Automated verification uses random isolated schemas and the actual ordered migrations; use an
explicit **dedicated test database**, never a shared demo/Supabase database:

```powershell
$env:TEST_DATABASE_URL = '<dedicated PostgreSQL test URL>'
node --test database/seeds/build2.integration.test.mjs
```

The ten checks cover fresh data, state coverage and purchase consistency, 14-day horizon,
idempotent reruns, upgrades from the old seed, per-day request fulfilment, empty/held/sold fixtures,
preserving tester changes, collision rollback, concurrent runners and environment/mode guards.
No application code, migrations, schema snapshots or dependencies are changed by SCRUM-152.
