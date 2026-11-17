export interface ExpiryService {
  expireHolds(limit?: number): Promise<number>;
  storageReady(): Promise<boolean>;
}
export class SeatHoldExpiryWorker {
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private stopped = true;
  private missingStorageLogged = false;
  constructor(
    private readonly service: ExpiryService,
    private readonly intervalMs = 1000,
    private readonly onError: (code: string) => void = (code) =>
      console.error('Seat hold sweep:', code),
  ) {
    if (!Number.isFinite(intervalMs) || intervalMs < 10 || intervalMs > 60_000)
      throw new RangeError('Invalid sweep interval');
  }
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(0);
  }
  private schedule(delay: number): void {
    this.timer = setTimeout(() => {
      this.running = this.tick().finally(() => {
        this.running = undefined;
      });
    }, delay);
    this.timer.unref();
  }
  private async tick(): Promise<void> {
    let delay = this.intervalMs;
    try {
      if (await this.service.storageReady()) {
        this.missingStorageLogged = false;
        await this.service.expireHolds();
      } else {
        if (!this.missingStorageLogged) this.onError('STORAGE_NOT_MIGRATED');
        this.missingStorageLogged = true;
        delay = 30_000;
      }
    } catch (error) {
      this.onError((error as { code?: string }).code ?? 'SWEEP_FAILED');
      delay = Math.max(this.intervalMs, 5000);
    } finally {
      if (!this.stopped) this.schedule(delay);
    }
  }
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
}
