import { useEffect, useState } from 'react';

/**
 * Remaining hold time in ms, or null before the first tick. The deadline is absolute and is
 * corrected by the server clock, so reloading the page never restarts or extends the 10 minutes.
 */
export function useCountdown(expiresAt: string, serverTime: string): number | null {
  const [remaining, setRemaining] = useState<number | null>(null);
  useEffect(() => {
    const expires = Date.parse(expiresAt);
    const skew = Date.parse(serverTime) - Date.now();
    let timer: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      const left = Math.max(0, expires - (Date.now() + skew));
      setRemaining(left);
      // The hold has expired: stop ticking in the background.
      if (left === 0) clearInterval(timer);
    };
    const first = setTimeout(tick, 0);
    timer = setInterval(tick, 500);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [expiresAt, serverTime]);
  return remaining;
}
