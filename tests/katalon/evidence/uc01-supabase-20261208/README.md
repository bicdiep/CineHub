# CineHub — private Supabase setup and UC01 rerun

Completed on 8 December 2026 (UTC+07:00).

- Project: `cinehub-triem-test`, Free, Singapore, PostgreSQL 17.12.
- Dashboard: https://supabase.com/dashboard/project/xotmwrmodjzojqkorfdz
- Application: http://localhost:5173
- Clean application checkout: `C:/Users/Admin/.codex/worktrees/supabase-triem/CineHub`.
- Application baseline: current main, `d9e2144b0687ca0b53d7bfd27520da273d16cc68`.
- Schema: `db/migrations/schema.sql` (001–010), 31 public tables.

## Seed and Storage

The group's current full seed was run against this project, with its own backend
configuration. It created 10 seed accounts (1 admin, 6 customers, 3 distributors),
12 movies, 2 rooms, 30 showtimes, 69 bookings, 138 tickets, 69 payments and 4 refunds.
The UC01 rerun added two unique synthetic customers, bringing users to 12.
The public catalogue returns 5 now-showing and 3 coming-soon approved movies.

Storage buckets: `avatars` private, `posters` public. All 12 original movie posters
were uploaded to this project's `posters` bucket; every database poster URL points
there, and all 12 public URLs returned HTTP 200 with image content types. An initial
source fetch for `me-min.jpg` failed transiently; one rerun uploaded it successfully.
The seeded admin login returned role ADMIN (HTTP 200); logout returned HTTP 204.

Data API was disabled during project creation as required by the group guide.
Existing `service_role` credentials are configured only in ignored local backend
environment files. No new API key was created and no secret is included here.
Demo account password is the `CINEHUB_DEMO_PASSWORD` entry in the application
checkout's private `.env`. The admin email is `admin@scrum84.example.test`.

## Actual Katalon result

Katalon Studio 11.7.0, Chrome 158.0.8127.108, driver 158.0.8127.107.
Suite run `20261208_220747`, started 22:07:51.713 UTC+07:00:

- Customer registration succeeds, then Customer login succeeds: Pass (14.306 s).
- Duplicate email rejected; original account remains usable: Pass (16.368 s).
- Password confirmation mismatch rejected; no account is created: Pass (12.298 s).
- Total: **3 Pass / 0 Fail / 0 Error / 0 Skipped**, 43.125 s.

The historical suite artifact is named `UC01_Build1`; this rerun explicitly used
the current-main application and Supabase seed, not the build-1 application.
The ignored `local-uc01` profile was updated to the new application checkout.
The helper supports an explicit frozen AUT commit; its guard still verifies exact
HEAD and no tracked application edits. The ignored application `.env.katalon`
records `EXPECTED_AUT_COMMIT` for Studio installations that cache generated globals.

Earlier runs `220455` and `220612` stopped at the baseline guard before executing
browser/business assertions because Studio did not expose the new profile field.
They are retained as setup failures, not product failures or Pass results.

`verification.json` records baseline, counts, versions, per-case outcomes, original
JUnit hash and local helper hash. `suite-junit-summary.xml` is the native JUnit with
environment properties and verbose stdout/stderr removed. Screenshots are original
Katalon captures. Full native reports remain under the ignored test-project Reports
folder. At evidence collection time PR #43 was closed and unmerged, with no new
results pushed. The `publication` field in verification.json records that snapshot;
subsequent publication does not change the recorded test execution.
