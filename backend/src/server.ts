import { app } from './app.js';
import { env } from './config/env.js';
import { pool } from './database/pool.js';
import { SeatHoldingService } from './modules/booking-ticketing/seat-hold.service.js';
import { SeatHoldExpiryWorker } from './modules/booking-ticketing/seat-hold.worker.js';

const seatHoldWorker = new SeatHoldExpiryWorker(
  new SeatHoldingService(pool),
  env.SEAT_HOLD_SWEEP_INTERVAL_MS,
);
if (env.SEAT_HOLD_SWEEP_ENABLED) seatHoldWorker.start();

const server = app.listen(env.API_PORT, () => {
  console.info(`CineHub API listening on port ${env.API_PORT}`);
});

async function shutdown(signal: string): Promise<void> {
  console.info(`${signal} received; shutting down`);
  server.close(async () => {
    await seatHoldWorker.stop();
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
