/** UC27 uses stored occupied-until snapshots, not today's film length/cleaning setting. */
export interface Interval {
  roomId: string;
  start: number;
  end: number;
}
export function hasOverlap(a: Interval, b: Interval): boolean {
  return a.roomId === b.roomId && a.start < b.end && b.start < a.end;
}

/** Gap endpoints suffice: the closest feasible point is desired, now, or a gap boundary. */
export function nearestFreeStarts(
  candidate: Interval,
  schedule: Interval[],
  now: number,
): number[] {
  const duration = candidate.end - candidate.start;
  const occupied = schedule.filter((s) => s.roomId === candidate.roomId);
  const earliest = Math.ceil((now + 1) / 60000) * 60000;
  const starts = new Set([Math.max(candidate.start, earliest), earliest]);
  for (const slot of occupied) {
    starts.add(slot.end);
    starts.add(slot.start - duration);
  }
  return [...starts]
    .filter(
      (start) =>
        start > now &&
        !occupied.some((slot) => hasOverlap({ ...candidate, start, end: start + duration }, slot)),
    )
    .sort((a, b) => Math.abs(a - candidate.start) - Math.abs(b - candidate.start) || a - b)
    .slice(0, 3);
}

/** UI repeat patterns are expanded to concrete offset-bearing drafts before POST. */
export function emptyConflict(
  status: import('./scheduling.types.js').ConflictCheckResult['status'],
) {
  return {
    status,
    conflictingShowtimes: [],
    conflictingCandidateIndexes: [],
    nearestAvailableStartTimes: [],
  };
}
