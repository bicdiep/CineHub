# CineHub demo seed (SCRUM-84 / CH-67)

## Clone and run the complete Build-2 demo

Use Node.js 24 and your **own non-production** PostgreSQL/Supabase database.

1. Run `npm ci` at the repository root, then copy `.env.example` to `.env`.
2. Set `DATABASE_URL`, `JWT_SECRET` and `CSRF_SECRET` in your private `.env`.
   Apply `db/migrations/schema.sql` once on a fresh database (or the ordered migrations;
   do not apply both). Supabase setup: [../../docs/supabase-setup.md](../../docs/supabase-setup.md).
3. Set `CINEHUB_ALLOW_DEMO_SEED=1` and choose `CINEHUB_DEMO_PASSWORD` (8+ characters).
   Set the optional role-specific password variables below before the first seed if needed.
4. Run `npm run seed:build2`. This is the full **25-film / three-room** Build-2 seed.
   Running `demo.mjs` without `--build-2` creates only the 12-film base demo.
5. Start `npm run dev:api` and `npm run dev:web`, then visit `http://localhost:5173`.

Customer: `customer-a@scrum84.example.test`; admin: `admin@scrum84.example.test`;
distributor A: `distributor@scrum84.example.test`. Each uses the password **you set** in
`CINEHUB_DEMO_PASSWORD`, not a password copied from somebody else's local machine.
Posters are included in Git under `frontend/public/seed-posters/`; no movie-site connection
or Supabase Storage service key is needed to seed or display these 25 posters.

Verify with the read-only SQL in `verify-build2.sql`. On a fresh Build-2 database expect
25 films, 9 released APPROVED films, 3 future APPROVED films, 5 PENDING, 4 REJECTED and
4 DRAFT films. IDs and showtime/booking counts vary with the seed date; use fixture keys.
Seed failures roll back the SQL transaction. Do not reset a database with someone else's edits.

Run from the repository root with Node.js 24 after `npm ci`, on a database that already has the
schema (`db/migrations/schema.sql`). The seed makes no schema changes and needs no running API.

| Command                                                     | Result                         |
| ----------------------------------------------------------- | ------------------------------ |
| `node --env-file=.env database/seeds/demo.mjs --admin-only` | Only the Administrator account |
| `node --env-file=.env database/seeds/demo.mjs`              | The full demo data set (below) |

Environment (in `.env` or the terminal):

| Variable                                    | Meaning                                                                      |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| `DATABASE_URL`                              | The database to fill                                                         |
| `CINEHUB_ALLOW_DEMO_SEED=1`                 | Required; the seed also refuses `NODE_ENV=production`                        |
| `CINEHUB_DEMO_PASSWORD`                     | Password of every seeded account, 8+ characters; stored only as bcrypt hash  |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Optional for application uploads; bundled seed posters do not use these keys |
| `SUPABASE_POSTER_BUCKET`                    | Optional, default `posters`                                                  |

Keep the password outside Git and send it to the team privately. A rerun never changes the
password of an account that already exists.

## Accounts

All in the domain `@scrum84.example.test`:

| Account                     | Role        | State                                               |
| --------------------------- | ----------- | --------------------------------------------------- |
| `admin`                     | ADMIN       | Created by `--admin-only` and by the full run       |
| `customer-a` … `customer-f` | CUSTOMER    | Have bought tickets; a and b have genre preferences |
| `distributor`               | DISTRIBUTOR | ACTIVE, owns the base source films (Dist-A)         |
| `distributor-pending`       | DISTRIBUTOR | PENDING_APPROVAL (to test UC15 approve)             |
| `distributor-rejected`      | DISTRIBUTOR | REJECTED with a reason                              |

## Films

Twelve films from Rapchieuphim (`movies-source.json`: title, duration, genres, age rating, synopsis,
trailer and source page). Films are matched by title; reruns avoid duplicates and preserve tester-edited metadata.

| Status                | Films                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------- |
| APPROVED, Now Showing | Ebenezer, Thám Tử Siêu Mông, Dune, Godzilla Trừ Không, Wildwood                             |
| APPROVED, Coming Soon | Đấu Trường Sinh Tử, Amrum, Mẹ Mìn                                                           |
| PENDING               | Phi Vụ Bông Tuyết Vàng, Pororo (each sends a notification to the admin)                     |
| REJECTED              | Đơn Hàng Ma Ám (synthetic rights-document rejection; the distributor can edit and resubmit) |
| DRAFT                 | Lô Tô                                                                                       |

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

`movies.poster_path` is a relative `/seed-posters/<filename>.jpg` URL served by the
front-end. All 25 distinct posters are committed with the source; both Vite dev and the
production front-end build include them. `poster_source` retains the original attribution.
The seed checks each bundled file before any SQL writes and makes no image-site requests or
Storage uploads. Application uploads through `/api/v1/posters/...` remain a separate feature.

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

| Fixture              | How to identify / use it                                                                                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Distributors         | Adds Dist-B and Dist-Empty ACTIVE accounts plus master login fixtures (see mapping below). Existing `distributor`, `distributor-pending`, `distributor-rejected` accounts: ACTIVE / PENDING_APPROVAL / REJECTED profiles (UC15)                                  |
| Films                | Adds 12 mixed-status Dist-A films (24 owned films total on fresh build-2), one APPROVED Dist-B film and a Dist-B PENDING request. Existing 12 source films cover APPROVED, DRAFT, PENDING and REJECTED (UC11/13/16); Now Showing and Coming Soon remain distinct |
| Rooms/layouts        | Demo R1 (2D) and Demo R2 (IMAX) stay active; Demo R3 (3D) starts inactive, has Standard/VIP/Couple seats, and blocked C3 (UC17)                                                                                                                                  |
| Rolling schedule     | Base purchased screenings extend through the next **14 Vietnam calendar days**, retaining the previous seven days for reports                                                                                                                                    |
| Requests             | Four fixtures, with `audit_log.new_value.seedKey = SCRUM-152/request/{pending,accepted,rejected,scheduled}`; dates are relative to the first seed date                                                                                                           |
| Scheduled request    | One 07:00 Demo R1 screening on each of two requested days; all are linked by `request_id`. Completion is true per day, not just by total count (UC19/20/27)                                                                                                      |
| Empty screenings     | 10:00 Demo R2 on each of the next 14 days, with AVAILABLE inventory and no purchases. Use for scheduling changes/cancellation when UC26 is integrated                                                                                                            |
| Held screening       | Demo R2 at 14:00 tomorrow: one ACTIVE hold lasting 10 minutes from its first creation. A same-day rerun does not renew it; after expiry, create a fresh hold through UC07 when testing held-seat blocking                                                        |
| Cancellation history | Cancelled Demo R2 screening at 10:00 tomorrow, with reason, actor and timestamp; it does not block the coincident scheduled fixture                                                                                                                              |
| Bookings/revenue     | The base hold → booking → tickets → payment chain includes future VALID, past PAST and CANCELLED/refunded purchases across six customers (UC09/14/21/25)                                                                                                         |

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
- Demo R3 layout/seats are created only when this run inserts the room. An existing R3 is left

* entirely untouched, including activation, screen type, dimensions, layout versions and seats.
  +- The base demo's existing room/layout checks still reject incompatible edits rather than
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

The fourteen checks cover fresh data, state coverage and purchase consistency, 14-day horizon,
idempotent reruns, upgrades from the old seed, per-day request fulfilment, empty/held/sold fixtures,
preserving tester changes (including R3 activation, screen type and a resized version-2 layout),
an existing nonstandard R3, cross-owner sales/submissions, compatibility login hashes, collision
rollback, concurrent runners and environment/mode/password guards.
No application code, migrations, schema snapshots or dependencies are changed by SCRUM-152.

### Master SCRUM-144: accounts and fixture selection

This is a **fixture map**, not a claim that every master case passes without preparation. Source:
the retained 211-case `CineHub_Test_Cases.xlsx` merge input (09/12/2026), especially UC02/06,
UC11–14, UC21/25, and `SCRUM-131-Khang.xlsx` **Seed Data** sheet. Do not silently substitute
dates/IDs/accounts and report the original case as executed. Record the resolved fixture IDs,
seed date, any adapted values and application commit with the execution evidence. The master
definitions and expected results are unchanged by this seed PR.

Build-2 adds compatibility **login accounts** (separate users, not aliases for existing owners):

| Master login               | Role / profile                          | Password environment before the FIRST seed                             |
| -------------------------- | --------------------------------------- | ---------------------------------------------------------------------- |
| `customer@cinehub.vn`      | CUSTOMER                                | `CINEHUB_DEMO_CUSTOMER_PASSWORD` = master UC02/06 Customer password    |
| `admin@cinehub.vn`         | ADMIN                                   | `CINEHUB_DEMO_ADMIN_PASSWORD` = master UC02 Admin password             |
| `distributor@cinehub.vn`   | DISTRIBUTOR / ACTIVE                    | `CINEHUB_DEMO_DISTRIBUTOR_PASSWORD` = master UC02 Distributor password |
| `pending_dist@cinehub.vn`  | DISTRIBUTOR / PENDING_APPROVAL          | Same Distributor password variable                                     |
| `rejected_dist@cinehub.vn` | DISTRIBUTOR / REJECTED, reason recorded | Same Distributor password variable                                     |

Set these in your private `.env` before `--build-2`; each must be at least 8 characters. UC02
uses different sample passwords for Customer, Admin and Distributor: copy each value from its
master case, rather than assuming all use the Customer password. If a variable is omitted, that
role uses `CINEHUB_DEMO_PASSWORD`. Existing hashes are never changed: changing an environment
variable after the first seed is not a password reset. Use a fresh personal database for literal
master credential runs if those users already have another password. No cleartext password is
stored in SQL or committed configuration.

Ownership fixtures use the original domain and `CINEHUB_DEMO_PASSWORD`:

| Logical owner | Account                                  | Fresh build-2 data                                                                                               |
| ------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Dist-A        | `distributor@scrum84.example.test`       | 24 films (12 source + 12 mixed DRAFT/PENDING/APPROVED/REJECTED), four request states, base bookings              |
| Dist-B        | `distributor-b@scrum84.example.test`     | One APPROVED film, one PENDING request, two paid one-ticket bookings in Demo R1 at 10:00 on first-seed day +1/+2 |
| Dist-Empty    | `distributor-empty@scrum84.example.test` | ACTIVE; no film, request, screening or sale                                                                      |

The Dist-B movie marker is `SCRUM-152/movie/owner/13`; its request marker is
`SCRUM-152/request/dist-b`. Resolve IDs with `verify-build2.sql`, never hard-code auto-generated IDs.
Other owners' added films use markers `SCRUM-152/movie/owner/1` through `/12`. Reruns preserve
their edited titles/status, Dist-B purchases, requests and room changes. Extra purchases are
fixtures for owner filtering, not fixed expected totals for UC21.

| Use case(s)                                                     | Seed / setup for execution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UC01 Register                                                   | Fresh unique email/tax code each run; no pre-existing user for the successful registration case. Base/build-2 supplies existing duplicates if the case names them.                                                                                                                                                                                                                                                                                                                                                                        |
| UC02 Login                                                      | Compatibility `@cinehub.vn` login accounts above, configured to the exact case passwords before first seed. Negative/blank/nonexistent values remain as written.                                                                                                                                                                                                                                                                                                                                                                          |
| UC03 Profile, UC24 Logout                                       | Base Customer A/B and their sessions/preferences, or an explicitly recorded compatibility user. Upload/avatar validation needs the case files.                                                                                                                                                                                                                                                                                                                                                                                            |
| UC04 Catalogue, UC05 Search                                     | Base source films and genres; build-2 adds more APPROVED/hidden-status films. Resolve movie IDs/titles from SQL; results/counts differ from a fresh base-only database.                                                                                                                                                                                                                                                                                                                                                                   |
| UC06 Movie details                                              | `customer@cinehub.vn` for login/resume; resolve an APPROVED movie with future screenings, a non-public movie and a coming-soon movie without screenings. Literal IDs 1/2/999999, already-started-today and missing-trailer variants need the specific case preconditions; do not assume they match seed IDs.                                                                                                                                                                                                                              |
| UC07 Hold, UC08 Checkout                                        | Base rooms/prices + build-2 empty future screenings; prepare the case's seats/hold state in an isolated database. Preserve PA4 case fixtures/expected prices. PA5 voucher case TC-UC08-08 remains N/A, not a seed feature.                                                                                                                                                                                                                                                                                                                |
| UC09 Booking history, UC10 Cancel booking                       | Base Customer A–F VALID/PAST/CANCELLED purchases and completed refunds. Select a future eligible booking for cancellation; record its ID and cancellation cutoff.                                                                                                                                                                                                                                                                                                                                                                         |
| UC11 Film submit, UC12 Request, UC13 Track                      | Dist-A/B for ownership isolation; Dist-Empty for empty state; A's >20 mixed film records for pagination. B has its own film AND request. Exact rejection reasons, two-room linked request, date ranges, upload files and fault injection must still be prepared from each case.                                                                                                                                                                                                                                                           |
| UC14 Distributor revenue                                        | Dist-A/B have separate paid sales; use matching customer/film/date IDs and SQL sums. Exact controlled totals or older-month examples require the master case's isolated fixture.                                                                                                                                                                                                                                                                                                                                                          |
| UC15 Distributor review, UC16 Film review, UC19 Request review  | Base pending/rejected profiles and films; build-2 four A request states plus B pending request. Review changes persist; use a fresh database to replay first-state scenarios.                                                                                                                                                                                                                                                                                                                                                             |
| UC17 Rooms/layout                                               | Demo R3 starts INACTIVE 3D, 3x6, blocked C3; activate/resize/create v2 via UC17. A rerun preserves it. Base Demo R1/R2 retain their stricter purchased-layout checks.                                                                                                                                                                                                                                                                                                                                                                     |
| UC18 Prices                                                     | Base Standard/VIP/Couple price history; prepare exact effective dates/prices and restore the case fixture between scenarios.                                                                                                                                                                                                                                                                                                                                                                                                              |
| UC20 Schedule, UC22 AI summary, UC26 Edit/cancel, UC27 Conflict | **Use the separate SCRUM-131-Khang.xlsx Seed Data fixture**, D=28/12/2026, Phòng 3/4/7 (and inactive 5), films B/C/D/E/H, S1/S2, E1–E9, R1/R2. Build-2 Demo R1/R2/R3 and rolling dates are NOT replacements or an E1–E9 mapping. Restore that fixture per case; if D has passed, shift all its dates together and record the adjustment. AI counters/stubs and invalid-duration mock port are separate test setup, not SQL seed data. UC26 also needs SCRUM-146 code.                                                                     |
| UC21 Sales statistics, UC25 Sold tickets                        | Build-2 supports browsing, owner filters, ticket pagination and VALID/PAST/CANCELLED detail with SQL-derived totals. **TC-UC21-02** needs its controlled 3-ticket/380,000 VND fixture, expired/failed holds and later price change; it is not the build-2 aggregate. **TC-UC25-02** needs the named `minhanh.qa@cinehub.test` / Bầu Trời Đỏ / booking-code fixture from the master, not a fabricated alias to a demo purchase. Older-month, network-failure/retry and exact search fixtures remain case setup. Screens require SCRUM-140. |
| UC23 Recommendations                                            | Base Customer A/B genre preferences and approved films; prepare the case-specific history, exclusions and fallback/provider conditions.                                                                                                                                                                                                                                                                                                                                                                                                   |

Do not run the SCRUM-131 scheduling fixture on top of an already edited shared database. Use
separate personal migrated databases/snapshots for the rolling demo and fixed master fixtures.
The mapping is documented here so a missing controlled fixture is reported as **not prepared**,
not as an application failure or a passed case. No master execution result cells are filled by seeding.

### Build-2 catalog data quality (11/12/2026)

The 13 ownership/pagination films now use independent real-film records from
`build2-movies-source.json`. Every record has a source URL, checked date, synopsis,
runtime, genres, classification and distinct poster. Runtime corrections for Dune Part Two
and Look Back cite the NZ Classification Office and JFDB respectively.
All 25 film posters are bundled under `frontend/public/seed-posters/`; seeding works offline
and does not upload them to Supabase. Poster origins remain in the source JSON files.
These poster assets are used for the course demonstration; their artwork belongs to its owners.

Film metadata describes the source work; owner, approval/rejection state, release dates used
for the rolling demo schedule, bookings and requests are explicitly synthetic demo scenarios.
The unrelated placeholder trailers from the original source were replaced by independently
checked official trailers. All 25 records have trailer title/channel evidence. Original release
dates remain in JSON; rolling demo schedule dates are synthetic.

On an old database, rerunning `--build-2` upgrades only exact untouched Build-2 placeholder
metadata in place. IDs, owners, workflow states, booking/payment chains and seed markers remain.
Tester-edited titles/descriptions are preserved. Existing screening runtime is adjusted only
when it fits within the former interval; an expansion aborts the entire transaction for review.
No database reset is needed. Run first against an isolated migrated test database, then the
explicit non-production demo database.

### Full 25-film source audit (11/12/2026)

All 25 seed records now require a release date, runtime, classification, synopsis, genres, local poster, source URLs and a trailer with checked YouTube title/channel metadata. A missing mandatory field aborts before database writes. See metadata-audit.json for each film, source links, version notes and poster hashes.

The unreleased Ice Age: Boiling Point draft was replaced by the released Lo To (100 minutes, T16); no unverified 94-minute/P assumption remains. The exact legacy draft can migrate in place only when unchanged and without screenings. The public catalogue uses Godzilla Minus Zero (135 minutes), with its correct poster. Dune Part One's 165-minute Vietnam rerun is explicitly distinguished from the original edition; Dune Part Two here is the 166-minute 2024 source work. Distinct editions must not be silently substituted.

Official trailer links were supplied for all films, including Amrum, Madoka, Uranus, Kumanthong, North and Don Hang Ma Am. Bo Gia's review video was replaced by its official trailer. REJECTED is a synthetic rights-document workflow case and no longer incorrectly asserts that Don Hang Ma Am has no official trailer.
