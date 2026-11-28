import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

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
});

export const env = envSchema.parse(process.env);
