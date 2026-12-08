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
