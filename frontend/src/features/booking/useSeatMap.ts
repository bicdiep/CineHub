import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../shared/api/http.js';
import { fetchSeatMap } from './seatHoldApi.js';
import type { SeatMap } from './seatHoldApi.js';

/** F3.2 / NFR2: the chart shows a hold or release of another customer within 2 seconds. */
export const POLL_INTERVAL_MS = 1000;

export type SeatMapLoad =
  | { status: 'loading' }
  | { status: 'ready'; map: SeatMap; stale: boolean }
  | { status: 'error'; code: string };

/**
 * Loads the seat map, then refreshes it every second. Requests never overlap: the next one is
 * scheduled when the previous one ends. A failed refresh keeps the last map (marked stale);
 * polling pauses while the tab is hidden and resumes at once when it becomes visible.
 */
export function useSeatMap(showtimeId: string): { load: SeatMapLoad; refresh: () => void } {
  const [load, setLoad] = useState<SeatMapLoad>({ status: 'loading' });
  const kick = useRef<() => void>(() => undefined);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let again = false;
    // Responses can arrive out of order after `refresh()`; keep the newest server snapshot.
    let newest = '';

    const schedule = () => {
      clearTimeout(timer);
      if (active && !document.hidden) timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
    };

    async function poll() {
      if (!active) return;
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      clearTimeout(timer);
      try {
        const map = await fetchSeatMap(showtimeId);
        if (active && map.serverTime >= newest) {
          newest = map.serverTime;
          setLoad({ status: 'ready', map, stale: false });
        }
      } catch (error) {
        if (active) {
          const code = error instanceof ApiError ? error.code : 'UNKNOWN';
          setLoad((prev) =>
            prev.status === 'ready' && code !== 'SHOWTIME_NOT_FOUND'
              ? { ...prev, stale: true }
              : { status: 'error', code },
          );
        }
      } finally {
        inFlight = false;
        if (again) {
          again = false;
          void poll();
        } else schedule();
      }
    }

    const onVisibility = () => {
      if (!document.hidden) void poll();
      else clearTimeout(timer);
    };
    kick.current = () => void poll();
    document.addEventListener('visibilitychange', onVisibility);
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [showtimeId]);

  const refresh = useCallback(() => kick.current(), []);
  return { load, refresh };
}
