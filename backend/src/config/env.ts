import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

const DEFAULT_GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().min(1).default('cinehub'),
  JWT_AUDIENCE: z.string().min(1).default('cinehub-web'),
  CSRF_SECRET: z.string().min(32),
  // 24 giờ = 1440 phút | 30 ngày = 43200 phút
  SESSION_TTL_MINUTES: z.coerce.number().int().min(1).max(43200).default(1440),
  REMEMBER_ME_TTL_MINUTES: z.coerce.number().int().min(1).max(43200).default(43200),
  BCRYPT_COST: z.coerce.number().int().min(10).max(14).default(10),
  // UC03 avatars. Default: <repo>/uploads/avatars. In production point it at a persistent volume.
  AVATAR_DIR: z
    .string()
    .min(1)
    .default(fileURLToPath(new URL('../../../uploads/avatars', import.meta.url))),
  // UC11 movie posters. Default: <repo>/uploads/posters. In production point it at a persistent volume.
  POSTER_DIR: z
    .string()
    .min(1)
    .default(fileURLToPath(new URL('../../../uploads/posters', import.meta.url))),
  // Supabase Storage for avatars and posters. Both values set: files go to the buckets below;
  // either one empty: the local folders above. The service_role key stays on the server.
  SUPABASE_URL: z
    .string()
    .trim()
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  SUPABASE_SERVICE_ROLE_KEY: z.string().trim().optional().default(''),
  SUPABASE_AVATAR_BUCKET: z.string().trim().min(1).default('avatars'),
  SUPABASE_POSTER_BUCKET: z.string().trim().min(1).default('posters'),
  ALLOWED_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:8080')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  SEAT_HOLD_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  SEAT_HOLD_SWEEP_INTERVAL_MS: z.coerce.number().int().min(10).max(60_000).default(1000),
  GEMINI_API_KEY: z.string().trim().optional().default(''),
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-2.5-flash'),
  GEMINI_API_BASE_URL: z.string().url().default(DEFAULT_GEMINI_API_BASE_URL),
  AI_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(10_000),
  AI_MAX_SYSTEM_CALLS_PER_DAY: z.coerce.number().int().min(1).default(1000),
  AI_MAX_CUSTOMER_CALLS_PER_DAY: z.coerce.number().int().min(1).default(5),
  AI_SUMMARY_MAX_WORDS: z.coerce.number().int().min(10).max(500).default(150),
  AI_SUMMARY_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(8192).default(1024),
  AI_FAILURE_COOLDOWN_MS: z.coerce.number().int().min(0).max(3_600_000).default(180_000),
});

export const env = envSchema.parse(process.env);
