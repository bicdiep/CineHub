export interface HoldCountdownSync {
  expiresAt: string;
  serverTime: string;
  remainingSeconds: number;
}

export function createCountdownController(
  sync: HoldCountdownSync,
  onTick: (secondsLeft: number, formatted: string) => void,
  onExpired: () => void,
) {
  const serverTimeMs = Date.parse(sync.serverTime);
  const expiresAtMs = Date.parse(sync.expiresAt);
  const clientClockSkewMs = serverTimeMs - Date.now();
  let timerId: ReturnType<typeof setInterval> | null = null;
  let isStopped = false;

  function calculateSecondsRemaining(): number {
    const estimatedServerNow = Date.now() + clientClockSkewMs;
    return Math.max(0, Math.floor((expiresAtMs - estimatedServerNow) / 1000));
  }

  function stop() {
    isStopped = true;
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function tick() {
    if (isStopped) return;
    const remaining = calculateSecondsRemaining();
    const minutes = Math.floor(remaining / 60);
    const seconds = remaining % 60;
    onTick(remaining, `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`);
    if (remaining <= 0) {
      stop();
      onExpired();
    }
  }

  function start() {
    if (isStopped) return;
    tick();
    if (!isStopped && calculateSecondsRemaining() > 0) {
      timerId = setInterval(tick, 1000);
    }
  }

  return { start, stop, calculateSecondsRemaining };
}
