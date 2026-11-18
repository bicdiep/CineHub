# Movie catalog

Own read-only movie browsing, search, filters, details and showtime query composition. Keep writes
to film data in `distributor-admin` and showtime data in `scheduling`.

## Public API (CH-69: UC04, UC06)

No login is needed (UC04, UC06 preconditions). Only `APPROVED` movies are returned. A movie is
**Now Showing** when its release date is on or before today and **Coming Soon** when it is later;
"today" is the local day in `Asia/Ho_Chi_Minh` (NFR10). Ids are decimal strings.

| Method | Path                           | Response                                                                                                                                                              |
| ------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/movies`               | `{ data: MovieSummary[], meta: { page, pageSize, total } }`. Query: `group=NOW_SHOWING\|COMING_SOON` (default Now Showing), `page` ≥ 1, `pageSize` 1–50 (default 12). |
| GET    | `/api/v1/movies/:id`           | `{ data: MovieDetails }` (adds `synopsis`, `trailerUrl`).                                                                                                             |
| GET    | `/api/v1/movies/:id/showtimes` | `{ data: Showtime[] }`: scheduled showtimes that have not started, in start order. Empty list = UC06 A2.                                                              |

- `MovieSummary`: `id, title, durationMin, releaseDate (YYYY-MM-DD), posterUrl, genres[], group`.
- `Showtime`: `id, startTime (ISO), date (local YYYY-MM-DD), time (local HH:mm), room { id, name,
screenType }, availableSeats, prices [{ seatType, price }]` (current price of each seat type in the
  room, cheapest first). `availableSeats` counts bookable units (a Couple seat is one unit); a seat
  whose hold has expired counts as available.
- Errors: `400 VALIDATION_FAILED` (bad list query), `404 MOVIE_NOT_FOUND` (missing, unpublished or
  malformed id; UC06 A1).
- Only `http(s)` trailer and poster links are returned. List and details are cacheable for 60 s;
  showtimes are `no-store` because seat counts change with every hold.

Selecting a showtime in the web app opens `/showtimes/:id/seats` (UC07, step 3/5).
