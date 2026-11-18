import type { AccountsConfig } from './accounts.types.js';

/** Subset of the validated `env` object (backend/src/config/env.ts) that Accounts needs. */
export interface AccountsEnv {
  JWT_SECRET: string;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  CSRF_SECRET: string;
  SESSION_TTL_MINUTES: number;
  REMEMBER_ME_TTL_MINUTES?: number;
  BCRYPT_COST: number;
}

export function accountsConfigFromEnv(env: AccountsEnv): AccountsConfig {
  return {
    jwtSecret: env.JWT_SECRET,
    jwtIssuer: env.JWT_ISSUER,
    jwtAudience: env.JWT_AUDIENCE,
    csrfSecret: env.CSRF_SECRET,
    sessionTtlSeconds: env.SESSION_TTL_MINUTES * 60,
    rememberMeTtlSeconds: (env.REMEMBER_ME_TTL_MINUTES ?? 43_200) * 60,
    bcryptCost: env.BCRYPT_COST,
  };
}
