# CineHub Build 1 demo seed (SCRUM-84 / CH-67)

Run from the repository root with Node.js 24 after `npm ci` and after applying the
SCRUM-51 migrations to an isolated **demo or QA database**. The seed makes no
schema changes and does not require the distributor or admin API.

1. Set `DATABASE_URL` to your demo/QA database and `CINEHUB_ALLOW_DEMO_SEED=1`.
2. Generate four bcrypt hashes (cost 10 or higher) for demo-only passwords using
   the project’s password helper, or a local bcrypt tool such as `htpasswd -nBC 10 demo`
   (enter the password when prompted and take the part after `demo:`). Supply
   them in the environment as shown below. Keep the passwords and hashes outside Git.
3. Run `node database/seeds/demo.mjs`.

| Account                            | Environment variable            |
| ---------------------------------- | ------------------------------- |
| `admin@scrum84.example.test`       | `CINEHUB_DEMO_ADMIN_HASH`       |
| `customer-a@scrum84.example.test`  | `CINEHUB_DEMO_CUSTOMER_A_HASH`  |
| `customer-b@scrum84.example.test`  | `CINEHUB_DEMO_CUSTOMER_B_HASH`  |
| `distributor@scrum84.example.test` | `CINEHUB_DEMO_DISTRIBUTOR_HASH` |

On a fresh database this creates one admin, two customers, one active distributor,
three Now Showing and three Coming Soon approved films, and two rooms. Each room
has 15 bookable units: A1–A6 Standard, B1–B6 VIP, C1–C3 Couple (each two columns wide).
There is one screening per room on each of the seven calendar days starting
tomorrow, in `Asia/Ho_Chi_Minh`. Coming Soon films have future release dates and no
screenings, so the booking demo uses Now Showing films. Each new screening starts
with 15 available inventory rows. The default demo prices are 90,000 / 120,000 /
200,000; the seed preserves any current prices already set by the database.

For SCRUM-69's booking checks, open the same future showtime in two independent
customer sessions. Use A1 for the concurrent hold case and A1/A2 for the whole-set
conflict case. Use a fresh, migrated QA database when a clean baseline is needed.
Rerunning on the same date does not duplicate fixtures or reset existing passwords,
seat ownership or bookings. A later run fills new calendar days and retains
existing screenings, including history. If a planned slot conflicts with another
screening, the database rejects the seed and the transaction rolls back.

## Posters

The posters of the six films are files in the public Supabase Storage bucket `posters`. The seed
writes their URLs to `movies.poster_path`, matching films by title, so a reset and reseeded database
shows the same images. The bucket is not part of the database: resetting the tables keeps the files.

| Film                                          | File in the bucket       |
| --------------------------------------------- | ------------------------ |
| Ebenezer Phép Màu Đêm Giáng Sinh              | `ebenezer.jpg`           |
| Thám Tử Siêu Mông: Ngôi Sao Và Mặt Trăng      | `tham-tu-sieu-mong.jpg`  |
| Dune: Hành Tinh Cát – Phần Một                | `dune-phan-mot.jpg`      |
| Đấu Trường Sinh Tử: Bình Minh Ngày Chiêu Quân | `dau-truong-sinh-tu.jpg` |
| Amrum                                         | `amrum.jpg`              |
| Mẹ Mìn: Giao Kèo Với Quỷ                      | `me-min.jpg`             |

To use another Supabase project, create a public bucket `posters` there, upload files with these
names and set `CINEHUB_DEMO_POSTER_BASE_URL` to
`https://<project-ref>.supabase.co/storage/v1/object/public/posters/` before running the seed.
A poster that was uploaded through the application is never overwritten.

## Film sources

The six films were selected from Rapchieuphim’s public film pages. The documented
now-showing endpoint returned an empty list. `movies-source.json` records the title,
duration, genres, Vietnam release date and source page for each film. It is a
reference snapshot. The runner loads `demo.sql`.

Seed dates for Coming Soon films are at least eight days ahead of the seed date
so they stay beyond the seven-day demo schedule. Dune uses the Vietnam re-release
date. The database uses demo descriptions, prices and showtimes. The seed runs
offline once dependencies are installed.
