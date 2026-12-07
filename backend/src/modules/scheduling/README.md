# Scheduling and conflict checks

SCRUM-127 / CH-109 implements UC20 creation and the shared UC27 conflict policy.
See [integration and reviewer instructions](../../../../docs/scheduling-integration.md).

- Admin-only HTTP routes are mounted by `createSchedulingModule` in `app.ts`.
- `SchedulingService` owns its transactions. The public read/check/create methods never accept a
  caller's PostgreSQL transaction.
- `ConflictCheckRule` functions compare half-open occupied intervals, including cleaning snapshots,
  and suggest up to three nearest free starts. Every batch candidate is compared against persisted
  screenings and unsaved siblings.
- Room locks (ordered by numeric ID) serialize against UC17. The PostgreSQL exclusion constraint is
  the final safety net for writers outside SchedulingService.
- New screenings snapshot the current room layout, initialize inventory and write audit records.
  Request completion and its notification are in the same transaction.
- Existing screenings and their layout/cleaning snapshots are preserved. Edit/cancel UC26 is the
  separate SCRUM-146 work item; this PR does not implement layout synchronization.
