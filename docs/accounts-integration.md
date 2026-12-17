# Accounts integration — SCRUM-70 (login, registration, sessions, role checks)

## Scope

`backend/src/modules/accounts-permissions/` adapts the Sprint 2 prototype (CH-20 / SCRUM-28) to the shared
skeleton: Customer and Distributor registration, login/logout, session expiry and server-side
role checks (F1.1–F1.3, F1.5, NFR4; SDP v1.2 §4.1, §4.2.1, §4.2.3). Admin accounts are seeded,
never self-registered. Distributor approval (PENDING_APPROVAL → ACTIVE) is outside this PR.

## HTTP contract (mounted at `/api/v1/auth`)

| Route                                                                                           | Auth                    | Result                                                                                                                      |
| ----------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `POST /register/customer` `{email,password,fullName}`                                           | none                    | 201 `{user}` · 400 · 409 `EMAIL_ALREADY_REGISTERED`                                                                         |
| `POST /register/distributor` `{email,password,fullName,companyName,representativeName,taxCode}` | none                    | 201 `{user,distributorStatus:'PENDING_APPROVAL'}` · 400 · 409 `EMAIL_ALREADY_REGISTERED` / `TAX_CODE_ALREADY_REGISTERED`    |
| `POST /login` `{email,password}`                                                                | none                    | 200 `{user,csrfToken,expiresAt,distributorStatus}` + HttpOnly cookie · 401 `INVALID_CREDENTIALS` · 403 `ACCOUNT_NOT_ACTIVE` |
| `POST /logout`                                                                                  | cookie + `X-CSRF-Token` | 204                                                                                                                         |
| `GET /me`                                                                                       | cookie                  | 200 `{userId,role,distributorStatus,csrfToken}`                                                                             |

Errors are `{ error: { code } }` (validation errors add `fields`, never submitted values). Every
state-changing request needs an allowed `Origin`. Bodies are `.strict()`: a request that tries to
send `role` or `status` is rejected with 400.

## Contracts for other modules

```ts
// Protect a route (order matters):
router.post(
  '/holds',
  accounts.authenticate,
  accounts.requireCsrf,
  accounts.requireRole('CUSTOMER'),
  handler,
);
// handler: req.auth is { userId, jti, role, distributorStatus } and is passed to
// SeatHoldingService directly as its CustomerSession (extra fields are ignored).
```

- The role is read from the database on every request, never from the token. Role/status
  changes and suspension take effect on the next request.
- Session expiry is absolute: `sessions.expires_at = clock_timestamp() + SESSION_TTL_MINUTES`.
  The JWT `exp` and the cookie `Max-Age` are derived from that same value.
- `POST /login` and `GET /me` also return `distributorRejectionReason` (the reviewer's reason while `distributorStatus` is `REJECTED`, otherwise `null`; UC02 A2).
- Registration (both roles) and change password share one password rule (`strongPassword`): 8+ characters, 1 uppercase, 1 number, 1 special character.
- Web app logout (UC24): a 401 from `POST /logout` (checked before CSRF) means the session is already gone and counts as success; any other failure, including 403 `CSRF_INVALID` (the session is still alive), keeps the user signed in and shows "Không đăng xuất được. Vui lòng thử lại.".
- Logout locks `sessions(jti)` FOR UPDATE, calls `releaseHoldsOfSession(jti, tx)` on the same
  client, revokes, commits. If the hook throws, everything rolls back and the session stays valid.
  The hook is a required constructor dependency (`SessionRevocationHook`).
- CSRF token = HMAC-SHA256(`CSRF_SECRET`, jti); no extra column is needed.

## Wiring (changes to files this PR does not own)

`backend/src/config/env.ts` — add to the zod schema:

```ts
JWT_SECRET: z.string().min(32),
JWT_ISSUER: z.string().min(1).default('cinehub-api'),
JWT_AUDIENCE: z.string().min(1).default('cinehub-web'),
CSRF_SECRET: z.string().min(32),
SESSION_TTL_MINUTES: z.coerce.number().int().min(1).max(10_080).default(1440),
BCRYPT_COST: z.coerce.number().int().min(10).max(14).default(12),
ALLOWED_ORIGINS: z
  .string()
  .default('http://localhost:5173')
  .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
```

`.env.example` — add (generate real values with `openssl rand -hex 32`; never commit them):

```
JWT_SECRET=
CSRF_SECRET=
SESSION_TTL_MINUTES=1440
BCRYPT_COST=12
ALLOWED_ORIGINS=http://localhost:5173
```

`backend/src/app.ts`:

```ts
import { env } from './config/env.js';
import { pool } from './database/pool.js';
import { accountsConfigFromEnv } from './modules/accounts-permissions/accounts.config.js';
import { createAccountsModule } from './modules/accounts-permissions/accounts.module.js';
import { SeatHoldingService } from './modules/booking-ticketing/seat-hold.service.js';

export const accounts = createAccountsModule({
  pool,
  config: accountsConfigFromEnv(env),
  allowedOrigins: env.ALLOWED_ORIGINS,
  secureCookies: env.NODE_ENV === 'production',
  revocation: new SeatHoldingService(pool),
});
app.use('/api/v1/auth', accounts.router);
// If originGuard/authenticate are used by other routers, also: app.use(accounts.errorHandler)
// before the app's own error handler.
```

`backend/package.json` — dependencies: `bcrypt`, `jsonwebtoken`; devDependencies:
`@types/bcrypt`, `@types/jsonwebtoken`. (`zod`, `pg`, `express` already exist.)

## Verification

```bash
npm ci && npm run lint && npm run format:check && npm run typecheck
TEST_DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/cinehub_test npm test
```

The suite builds a random schema from `test-fixtures/accounts-schema.sql` (a verbatim copy of
`db/migrations/001_extensions_accounts.sql` without `CREATE EXTENSION`), runs the tests
(Customer, Distributor, Admin, session expiry, logout, role changes, forged tokens, Origin/CSRF)
and drops only that schema. Without `TEST_DATABASE_URL` it is skipped; CI sets it.

## Schema alignment (db/migrations/001, CineHub v1.3)

- `users.full_name`, `distributor_profiles.representative_name` and `tax_code` are NOT NULL, so
  registration collects them. `tax_code` is UNIQUE and must match `^[0-9-]+$`.
- `approval_status` values are `PENDING_APPROVAL | ACTIVE | REJECTED`.
- Login looks users up with `lower(email)` (the unique index is on `lower(email)`; seeded admins
  may have mixed case) and stamps `users.last_login_at`.
- Unique violations are mapped by constraint name (`ux_users_email`,
  `distributor_profiles_tax_code_key`); any other violation surfaces as a 500.

## Open items for review

1. Not implemented yet although the schema has the columns: `sessions.remember_me`
   (24 h vs 30 days) and the `login_attempts` table (lockout / rate limiting, NFR4). Both need a
   decision and extra env/config, so they are left for a follow-up ticket.
2. Session lifetime is absolute (no sliding renewal); confirm against SDP §4.2.3.
3. `accounts-test-db.ts` duplicates the random-schema helper used by booking-ticketing tests;
   merge them once both PRs are on `main`.
