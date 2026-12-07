# Ticket Types & Prices Admin Integration Guide (UC18 / SCRUM-136)

## 1. Scope & Architecture Alignment

Implements **SCRUM-136 (CH-118 — UC18: Manage Ticket Types & Prices)** aligned with:

- **Vision v1.3 (`F6.4`, `NFR1`, `NFR4`, `NFR10`)**: Ticket types follow seat types (`STANDARD`, `VIP`, `COUPLE`); customer screens do not select a separate ticket type.
- **UCS v1.2 (`UC18`)**:
  - Basic Flow: View current ticket type prices, edit price & optional description, optionally schedule future `effectiveFrom`, save with confirmation.
  - Alternative Flow `A1`: Empty, negative, non-numeric, floating-point, or over-cap prices are rejected (`400 INVALID_PRICE`) without mutating database state.
  - Special Requirements: Price updates are **append-only** (`INSERT INTO seat_type_prices`); seats currently held (`hold_items.unit_price`) and sold tickets (`tickets.unit_price`) retain their snapshot price. Every change records the Administrator (`created_by`, `audit_log`) and timestamp.
- **SAD v1.1 (`§4.0`, `§4.2`, `§4.3`, `§4.4`)**:
  - `PricingService.getSeatTypePrices(at?: Date)` satisfies `ICinemaSetupQuery.getSeatTypePrices` consumed by Movie Catalog (`§4.2`).
  - All API timestamps use ISO 8601 with `+07:00` (`Asia/Ho_Chi_Minh`) via `formatVietnamIso`.
  - History pagination uses `PageRequest` (`page >= 1`, `size = 20` default, max `100`) and `Page<T>` (`{ items, page, size, totalItems }`).

## 2. Backend Module (`backend/src/modules/distributor-admin/pricing.*`)

- `pricing.types.ts`: Shared DTOs (`TicketPriceItem`, `ScheduledPriceEntry`, `PriceHistoryEntry`, `PricingOverview`, `Page<T>`), `PricingError`, `formatVietnamIso`.
- `pricing.policy.ts`: `PricingPolicy` validating `seatType`, `price` (`0..100_000_000` safe integer), optional `description` (`<= 500` chars), `effectiveFrom` (omitted/`null`/`""` -> immediate DB `clock_timestamp()`; otherwise ISO 8601 with timezone and `>= now - 60_000` ms), strict `.strict()` batch and query schemas.
- `pricing.repository.ts`: `IPricingRepository` / `PgPricingRepository` using parameterized SQL, `FOR UPDATE` on `seat_types`, strictly append-only `INSERT INTO seat_type_prices`, and `audit_log` (`entity_type = 'SEAT_TYPE_PRICE'`, `action = 'UPDATE_PRICE'`).
- `pricing.service.ts`: `PricingService` managing explicit `PoolClient` transactions (`lock_timeout = '3s'`, `statement_timeout = '5s'`, `ROLLBACK` + `release()` in `finally`), mapping PostgreSQL `23505` to `409 PRICE_EFFECTIVE_CONFLICT`.
- `pricing.controller.ts` / `pricing.routes.ts` / `pricing.module.ts`: Mounted in `backend/src/app.ts` under `/api/v1` with `Cache-Control: no-store`, `authenticate`, `requireRole('ADMIN')`, and `requireCsrf` on `PUT`.

### Endpoints

| Method & Path                         | Role    | Auth / CSRF                 | Response                        |
| ------------------------------------- | ------- | --------------------------- | ------------------------------- |
| `GET /api/v1/admin/pricing`           | `ADMIN` | Cookie JWT                  | `200 { data: PricingOverview }` |
| `GET /api/v1/admin/pricing/history`   | `ADMIN` | Cookie JWT                  | `200 Page<PriceHistoryEntry>`   |
| `PUT /api/v1/admin/pricing/:seatType` | `ADMIN` | Cookie JWT + `X-CSRF-Token` | `200 { data: TicketPriceItem }` |
| `PUT /api/v1/admin/pricing`           | `ADMIN` | Cookie JWT + `X-CSRF-Token` | `200 { data: PricingOverview }` |

## 3. Snapshot Compatibility with Booking & Catalog

- `SeatHoldingService.createHold` (`seat-hold.service.ts`) resolves `seat_type_prices` with `effective_from <= clock_timestamp() ORDER BY seat_type_id, effective_from DESC` and freezes `unit_price` into `hold_items` (and `CheckoutService` copies to `tickets`).
- `PgCatalogRepository.listUpcomingShowtimes` (`catalog.repository.ts`) reads the active `seat_type_prices` row at `asOf` (`effective_from <= $2 ORDER BY effective_from DESC LIMIT 1`).
- Because `PgPricingRepository` never mutates or deletes existing `seat_type_prices` rows, active holds and sold tickets always keep their historical prices while new holds and catalog views immediately pick up newly effective prices.

## 4. Frontend (`frontend/src/features/admin/`)

- Route: `/admin/pricing` (`AdminPricingPage.tsx`, `TicketPricingPanel.tsx`, `pricingAdminApi.ts`, `pricing-admin.css`), guarded for `ADMIN` in `frontend/src/app/App.tsx`.
- Strictly follows `docs/design_rules.md`: zero hardcoded `#hex` color values (`var(--...)` tokens only), `>= 44x44px` touch targets, `formatVnd` (`XXX.XXX đ`), `DD/MM/YYYY HH:mm` in `Asia/Ho_Chi_Minh`, WCAG 1.4.1 status icons, `360px` horizontal-scroll-safe table layout, and 100% Vietnamese copy.
