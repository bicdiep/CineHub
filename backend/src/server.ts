import { createApp } from './app.js';
import { env } from './config/env.js';
import { pool } from './database/pool.js';
import { accountsConfigFromEnv } from './modules/accounts-permissions/accounts.config.js';
import { aiAssistant as aiAssistantCore } from './modules/ai-assistant/ai.instance.js';
import { SeatHoldExpiryWorker } from './modules/booking-ticketing/seat-hold.worker.js';
import { createFileStore } from './storage/file-store.js';

// UC03 avatars and UC11 posters: Supabase Storage when configured, so every machine that shares
// the database also sees the same files; otherwise the local folders.
const supabaseStorage = {
  supabaseUrl: env.SUPABASE_URL,
  supabaseServiceKey: env.SUPABASE_SERVICE_ROLE_KEY,
};
const avatarStore = createFileStore({
  ...supabaseStorage,
  bucket: env.SUPABASE_AVATAR_BUCKET,
  localDir: env.AVATAR_DIR,
});
const posterStore = createFileStore({
  ...supabaseStorage,
  bucket: env.SUPABASE_POSTER_BUCKET,
  localDir: env.POSTER_DIR,
});

const { app, seatHoldingService } = createApp({
  pool,
  accountsConfig: accountsConfigFromEnv(env),
  allowedOrigins: env.ALLOWED_ORIGINS,
  secureCookies: env.NODE_ENV === 'production',
  simulateCheckout: env.NODE_ENV !== 'production',
  avatarStore,
  posterStore,
  aiCore: aiAssistantCore,
});

const seatHoldWorker = new SeatHoldExpiryWorker(
  seatHoldingService,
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
