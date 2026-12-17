# Scheduling notifications — SCRUM-166

SCRUM-166 implements CH140-BUG-02, CH140-BUG-03 and the missing cancellation audit reason. Based on `main` / `build-2` (`b27a2c9`). No migration or schema change.

## Behaviour

The Distributor portal reads its own persisted notifications using `GET /api/v1/distributor/notifications?page=1&size=20`. The server derives the owner from the authenticated session. Unknown query fields, including `userId`, `limit` and `before`, are rejected. SAD PageRequest/Page<T> is used: page starts at 1 (maximum 1,000,000); size defaults to 20 (range 1–50). The response contains `items`, `page`, `size` and `totalItems`; each item contains string `id`, `type`, `message`, `createdAt` with `+07:00`, and `isRead`. One SQL snapshot computes the page and total. IDs retain BIGINT precision and sort numerically descending, including the JSON aggregate. Responses use `Cache-Control: no-store`. Guest/expired sessions receive 401; Customer/Admin receive 403. This adds a read view without marking notices as read.

Page-number pagination is intentionally consistent with SAD. New arrivals can shift page boundaries between separate requests; the UI deduplicates by ID and the Reload control returns to page one.

Editing or cancelling a linked showtime produces a message containing its film, room and start time in Vietnam time, formatted as `DD/MM/YYYY lúc HH:mm`. Cancellation includes the saved reason. The reason is also persisted in `audit_log.reason` alongside the existing `new_value.cancelReason`; both remain in the scheduling transaction with the showtime, inventory, notification and request-status changes. Existing historical rows are not rewritten.

The read view is an addition after build-2. UC15–19 cases in the SCRUM-144 master explicitly exclude a notification inbox from the build-2 acceptance criteria; its absence must not be counted as a failure of those cases. SCRUM-158's scheduling notification concern is handled separately here.

The UI initially loads five notices, can load older pages or refresh the first page, and offers an explicit retry after a failed page request. Existing notices remain visible while retrying. An owner-keyed component remount prevents the previous account's list from remaining visible after an account switch. Historical stored message text is preserved; the readable formatter applies to new scheduling changes.

## Validation

- HTTP tests: role/authentication guards, owner filtering, BIGINT precision, SAD page/size/totalItems, +07:00, empty/out-of-range pages and forged-owner/legacy-query rejection.
- Message test: UTC-to-Vietnam midnight boundary and cancellation reason.
- Real Supabase QA schema: schedule a two-day request, edit one showtime, cancel it, verify request returns to ACCEPTED and only its owner sees the new readable notices.
- UI retest on 16 December: owner reads newly edited and cancelled showtimes; Load older displays ten rows; Reload returns to five. The narrow-window attempt produced an actual width of 480px, not 360px, with no horizontal overflow and 44px buttons. A true 360px check remains outstanding. Earlier 15 December cursor-based UI evidence is historical and is not evidence for the updated page-number contract.
- Database pagination regression on the final implementation: read every page with sizes 2 and 5, compare with numeric ID ordering in PostgreSQL, and require matching totals, unique IDs and no omissions for a stable dataset.

## Handoff

DistributorPortalPage only receives one import and one owner-keyed component mount immediately before its existing tabs. The shared navigation/header is untouched. Coordinate this small insertion with SCRUM-164 during review. Scope excludes the UC22 fix in SCRUM-165, QA159-BUG-02 owned by Khang, and changes to UC17 layout semantics.

The private QA schema and local test credentials are not production configuration and are not included in this documentation.
