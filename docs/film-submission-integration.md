# Submit Film Document — CH-98 / SCRUM-116 (UC11)

Film submission UI and API for **Active Film Distributors**, following UCS v1.2 §2.11 (UC11), §2.2
step 7 / A2 (UC02), UI Prototype Description v1.0 Screen D3, and `docs/design_rules.md`.

Depends on `CH-53` (`SCRUM-70` auth/session guards) and `CH-65` (`SCRUM-82` design tokens and shared
UI components).

## Scope & Architecture

- **Database (`db/migrations/010_movie_submission_fields.sql`, synced into `db/migrations/schema.sql`)**:
  - Adds `movies.age_rating TEXT NOT NULL DEFAULT 'P' CHECK (age_rating IN ('P', 'T13', 'T16', 'T18'))`.
  - Sets `DEFAULT CURRENT_DATE` on `movies.release_date` so UC11 omits `releaseDate` from its API/UI
    per UCS v1.2 & SAD §4.4.1 without breaking `movie-catalog` (UC04/UC06).
  - Adds `ux_movies_distributor_title` on `movies (distributor_id, lower(btrim(title)))` for race-safe
    UC11 A2 duplicate-title enforcement.
- **Backend (`backend/src/modules/distributor-admin/`)**:
  - `poster.storage.ts`: magic-byte validation (**JPG** / **PNG** only, ≤ 5 MB), stored in the Supabase
    Storage bucket `SUPABASE_POSTER_BUCKET` (default `posters`) when `SUPABASE_URL` and
    `SUPABASE_SERVICE_ROLE_KEY` are set, so an admin on another machine sees the poster of a pending
    film; otherwise an atomic write via temp file + rename into `POSTER_DIR` (default
    `<repo>/uploads/posters`, git-ignored). `movies.poster_path` stays `/api/v1/posters/<name>`. Strict
    filename regex `<distributorId>-<uuid>.(jpg|png)` preventing path traversal.
  - `film-submission.types.ts`: Zod `.strict()` schema, Draft vs Submit validation rules, HTTP(S)
    trailer link check.
  - `film-submission.repository.ts` & `film-submission.service.ts`: Active distributor enforcement,
    genre validation, duplicate title check (`409 MOVIE_TITLE_DUPLICATE`), `DRAFT` vs `PENDING`
    state transitions, `PENDING`/`APPROVED` edit lock (`400 CANNOT_EDIT_LOCKED_MOVIE`), atomic
    `audit_log` and Admin `notifications` (notified **only** on submit/resubmit, never on draft).
  - `film-submission.routes.ts`: mounted under `/api/v1` via `distributor-admin.module.ts`.
- **Frontend (`frontend/src/features/distributor/`)**:
  - `FilmSubmissionPage.tsx` (Screen D3: `/distributor/movies/new` and `/distributor/movies/:id/edit`),
    `PosterUploader.tsx`, `distributorApi.ts`, `filmValidation.ts`, `distributor.css`.
  - `DistributorPortalPage.tsx`: unlocks UC11 for `ACTIVE` distributors, lists own films with edit
    actions for `DRAFT` and `REJECTED`, and keeps non-`ACTIVE` distributors locked per UC02 step 7.

## HTTP Contract (mounted under `/api/v1`)

All `/distributor/*` routes attach `Cache-Control: no-store`, `authenticate`,
`requireRole('DISTRIBUTOR')`, and `requireActiveDistributor` (`403 DISTRIBUTOR_NOT_ACTIVE` for
`PENDING_APPROVAL` or `REJECTED`). Unsafe methods (`POST`, `PUT`) also enforce `originGuard` and
`requireCsrf`.

| Method & Path                        | Body / Content-Type                                                                          | Success                       | Error Codes                                                                                                                                    |
| :----------------------------------- | :------------------------------------------------------------------------------------------- | :---------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/posters/:filename`      | Public poster image (`nosniff`, sandbox CSP)                                                 | `200` JPG/PNG bytes           | `404 NOT_FOUND`                                                                                                                                |
| `GET /api/v1/distributor/genres`     | —                                                                                            | `200 { items }`               | `401 SESSION_INVALID`, `403 FORBIDDEN`, `403 DISTRIBUTOR_NOT_ACTIVE`                                                                           |
| `GET /api/v1/distributor/movies`     | —                                                                                            | `200 { items }`               | `401 SESSION_INVALID`, `403 FORBIDDEN`, `403 DISTRIBUTOR_NOT_ACTIVE`                                                                           |
| `GET /api/v1/distributor/movies/:id` | Path param `:id` (`^[1-9]\d*$`)                                                              | `200 { data }`                | `400 VALIDATION_ERROR`, `401`, `403`, `404 MOVIE_NOT_FOUND`                                                                                    |
| `POST /api/v1/distributor/posters`   | Raw `image/jpeg` or `image/png` (≤ 5 MB)                                                     | `201 { data: { posterUrl } }` | `400 INVALID_POSTER`, `401`, `403`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`                                                      |
| `POST /api/v1/distributor/movies`    | JSON `{ title, durationMin, ageRating, genreIds, synopsis, trailerUrl, posterUrl, isDraft }` | `201 { data }`                | `400 VALIDATION_ERROR/INVALID_GENRE/INVALID_POSTER`, `401`, `403`, `409 MOVIE_TITLE_DUPLICATE`                                                 |
| `PUT /api/v1/distributor/movies/:id` | Same JSON body (for `DRAFT` or `REJECTED` films only)                                        | `200 { data }`                | `400 VALIDATION_ERROR/CANNOT_EDIT_LOCKED_MOVIE/INVALID_GENRE/INVALID_POSTER`, `401`, `403`, `404 MOVIE_NOT_FOUND`, `409 MOVIE_TITLE_DUPLICATE` |

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test --workspace=@cinehub/api
npm run build --workspace=@cinehub/web
```
