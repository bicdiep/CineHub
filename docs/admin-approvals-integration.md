# Admin Approvals Integration — SCRUM-117 / CH-99 (UC15 & UC16)

## Scope & SAD v1.1 Architecture Mapping

Implements Administrator approval workflows for distributor registrations (UC15) and submitted
films (UC16) aligned with `SAD v1.1` (§4.0 Shared Types, §4.1 Accounts & Permissions, §4.4
Distributor Portal & Admin Management):

- **Accounts & Permissions (`backend/src/modules/accounts-permissions/`)**:
  - `DistributorStatusService` (`distributor-status.service.ts`) owns persistence of
    `distributor_profiles` approval decisions via `PgAccountsRepository.updateDistributorApprovalStatus`
    inside the caller-supplied `tx: PoolClient` (`setDistributorStatus(distributorId, decision, reviewerId, reason, tx)`),
    never opening or committing its own transaction.
- **Distributor Portal & Admin Management (`backend/src/modules/distributor-admin/`)**:
  - `ApprovalController` (`approval.controller.ts`) + `createApprovalRouter` (`approval.routes.ts`)
  - `ApprovalService` (`approval.service.ts`) — coordinates `FOR UPDATE` row locking, invokes
    `IAccountsDistributorAdmin.setDistributorStatus(..., tx)` for UC15, updates `movies` for UC16,
    and writes `audit_log` + `notifications` atomically in the same transaction.
  - `ApprovalPolicy` (`approval.policy.ts`) — validates `PageRequest` (`page`, `size`), BIGINT IDs,
    `APPROVE`/`REJECT` decisions with mandatory trimmed rejection reasons, and UC15/UC16 preconditions.
  - `PgApprovalRepository` (`approval.repository.ts`) — parameterized read/lock/movie/audit/notification
    SQL (`distributor-admin` never executes `UPDATE distributor_profiles`) and `formatVietnamIso`
    serializing timestamps with `+07:00` (`Asia/Ho_Chi_Minh`, `CINEMA_TIME_ZONE`).
- **Frontend (`frontend/src/features/admin/`)**:
  - `AdminPortalPage.tsx`, `DistributorApprovalsPanel.tsx`, `FilmApprovalsPanel.tsx`,
    `ReviewDecisionActions.tsx`, `adminApi.ts`, `admin.css`.

## HTTP API (mounted under `/api/v1`, `ADMIN` session cookie, CSRF on `PATCH`)

All routes attach `Cache-Control: no-store`, `authenticate`, and `requireRole('ADMIN')` per-route.
`PATCH` routes also enforce `requireCsrf` and global `originGuard`.

| Method & Path                                 | Query / Body (`PageRequest` & Decision)                     | Success                                         | Error Codes                                                                                                                                                            |
| :-------------------------------------------- | :---------------------------------------------------------- | :---------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/admin/distributors`              | `?status=PENDING_APPROVAL\|ACTIVE\|REJECTED&page=1&size=20` | `200 { items, page, size, totalItems, counts }` | `400 VALIDATION_ERROR`, `401 SESSION_INVALID`, `403 FORBIDDEN`                                                                                                         |
| `GET /api/v1/admin/distributors/:id`          | Path param `:id` (`^[1-9]\d*$`)                             | `200 { data }`                                  | `400 VALIDATION_ERROR`, `401 SESSION_INVALID`, `403 FORBIDDEN`, `404 DISTRIBUTOR_NOT_FOUND`                                                                            |
| `PATCH /api/v1/admin/distributors/:id/review` | `{ action: 'APPROVE' \| 'REJECT', reason?: string }`        | `200 { data }`                                  | `400 VALIDATION_ERROR`, `400 REJECTION_REASON_MANDATORY`, `401 SESSION_INVALID`, `403 FORBIDDEN/CSRF_INVALID`, `404 DISTRIBUTOR_NOT_FOUND`, `409 ALREADY_REVIEWED`     |
| `GET /api/v1/admin/movies`                    | `?status=PENDING\|APPROVED\|REJECTED&page=1&size=20`        | `200 { items, page, size, totalItems, counts }` | `400 VALIDATION_ERROR`, `401 SESSION_INVALID`, `403 FORBIDDEN`                                                                                                         |
| `GET /api/v1/admin/movies/:id`                | Path param `:id` (`^[1-9]\d*$`)                             | `200 { data }`                                  | `400 VALIDATION_ERROR`, `401 SESSION_INVALID`, `403 FORBIDDEN`, `404 MOVIE_NOT_FOUND`                                                                                  |
| `PATCH /api/v1/admin/movies/:id/review`       | `{ action: 'APPROVE' \| 'REJECT', reason?: string }`        | `200 { data }`                                  | `400 VALIDATION_ERROR`, `400 REJECTION_REASON_MANDATORY`, `401 SESSION_INVALID`, `403 DISTRIBUTOR_NOT_ACTIVE/FORBIDDEN`, `404 MOVIE_NOT_FOUND`, `409 ALREADY_REVIEWED` |

### Pagination, Timestamps & Schema Alignment Notes (`SAD v1.1`)

- **Shared Pagination (`SAD §4.0`)**: List endpoints accept `PageRequest` (`page >= 1` default `1`,
  `size >= 1` max `100` default `20`; unknown query keys such as legacy `limit` return
  `400 VALIDATION_ERROR`) and return `Page<T>` extended with `counts`:
  `{ items, page, size, totalItems, counts }`.
- **Vietnam Timezone (`SAD §4.0`, `NFR10`)**: `reviewedAt`, `createdAt`, and `updatedAt` are
  serialized in ISO 8601 with explicit `+07:00` offset (`Asia/Ho_Chi_Minh`, reusing
  `CINEMA_TIME_ZONE` from `movie-catalog/catalog.types.ts`).
- **Omission of `Movie.releaseDate` (`SAD §4.4.1`)**: `releaseDate` is omitted from `AdminMovieItem`
  responses and from `FilmApprovalsPanel.tsx`. Because `db/migrations/002_catalog.sql` (`schema.sql`)
  currently retains `movies.release_date DATE NOT NULL` on `main`, this branch leaves `schema.sql`
  untouched and tracks the DB column removal as a separate database migration ticket.

### Error Envelope

```json
{
  "error": {
    "code": "ALREADY_REVIEWED",
    "message": "Hồ sơ này đã được xử lý trước đó."
  }
}
```

## Key Invariants (UCS v1.2)

- **UC15 (Approve Distributor)**:
  - Rejection requires non-empty `reason` after `.trim()` (`400 REJECTION_REASON_MANDATORY`).
  - Approval sets `approval_status = 'ACTIVE'` and clears `rejection_reason = NULL` through
    `IAccountsDistributorAdmin` (`DistributorStatusService.setDistributorStatus`).
  - Decisions are immutable: locking the `distributor_profiles` row `FOR UPDATE` guarantees that
    re-reviewing or concurrent second-admin requests receive `409 ALREADY_REVIEWED`.
  - Every decision writes `audit_log` (`DISTRIBUTOR_APPROVED` / `DISTRIBUTOR_REJECTED`) and
    `notifications` atomically in the same database transaction.
- **UC16 (Approve Film)**:
  - Film review lists and `counts` **only** include movies whose distributor has
    `approval_status = 'ACTIVE'` and whose movie status is in `('PENDING', 'APPROVED', 'REJECTED')`.
    `DRAFT` films and films from non-`ACTIVE` distributors are strictly hidden.
  - Attempting to review a `DRAFT` movie returns `404 MOVIE_NOT_FOUND`; reviewing a movie whose
    distributor is not `ACTIVE` returns `403 DISTRIBUTOR_NOT_ACTIVE`.
  - Approving a `PENDING` movie transitions `status` to `'APPROVED'`, making it immediately visible
    in public catalog (`CatalogService.listMovies` / `GET /api/v1/movies`), and writes both
    `audit_log` and `notifications` for the film's distributor.

## Local QA / Dev SQL Seed (Before SCRUM-116 Merges)

Run after applying migrations `001`–`007` and `database/seeds/demo.mjs` (which creates
`admin@scrum84.example.test` and active distributor `distributor@scrum84.example.test`). Note that
`release_date` is supplied in the SQL `INSERT` only to satisfy the existing `002_catalog.sql`
`NOT NULL` constraint; UC16 API/UI does not expose `releaseDate`:

```sql
-- 1. Create a PENDING_APPROVAL distributor for UC15 testing
WITH inserted_pending_dist AS (
  INSERT INTO users (role, full_name, email, phone, password_hash, status)
  SELECT
    'DISTRIBUTOR',
    'Nguyễn Minh Khôi',
    'pending-dist@qa.example.test',
    '0909123456',
    password_hash,
    'ACTIVE'
  FROM users
  WHERE lower(email) = 'distributor@scrum84.example.test'
  ON CONFLICT (lower(email)) DO NOTHING
  RETURNING id
)
INSERT INTO distributor_profiles (
  user_id, company_name, representative_name, tax_code, approval_status
)
SELECT
  id,
  'Công ty Phát hành Phim Sao Mai',
  'Nguyễn Minh Khôi',
  '0319888777',
  'PENDING_APPROVAL'
FROM inserted_pending_dist
ON CONFLICT (user_id) DO NOTHING;

-- 2. Create a PENDING film under the ACTIVE demo distributor for UC16 testing
INSERT INTO movies (
  distributor_id,
  title,
  synopsis,
  duration_min,
  release_date,
  trailer_url,
  status
)
SELECT
  u.id,
  'Chuyến Tàu Đêm Phương Nam',
  'Bộ phim tâm lý - phiêu lưu lấy bối cảnh tuyến đường sắt xuyên Việt.',
  118,
  CURRENT_DATE + INTERVAL '3 days',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'PENDING'
FROM users u
JOIN distributor_profiles dp ON dp.user_id = u.id
WHERE lower(u.email) = 'distributor@scrum84.example.test'
  AND dp.approval_status = 'ACTIVE'
ON CONFLICT (distributor_id, title, release_date) DO NOTHING;
```
