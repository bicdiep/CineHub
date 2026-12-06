-- Test fixture: verbatim copy of db/migrations/001_extensions_accounts.sql (users, distributor_profiles,
-- login_attempts, sessions), minus CREATE EXTENSION (needs superuser; only scheduling uses btree_gist).
-- Keep in sync with the migration; do not hand-edit columns here.
CREATE TABLE users (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role           TEXT NOT NULL CHECK (role IN ('CUSTOMER','DISTRIBUTOR','ADMIN')),
  full_name      TEXT NOT NULL,
  email          TEXT NOT NULL,
  phone          TEXT CHECK (phone ~ '^0[0-9]{9}$'),
  password_hash  TEXT NOT NULL,                 -- bcrypt, cost >= 10 (NFR4)
  avatar_path    TEXT,                          -- file kept on the CineHub server
  status         TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','BANNED')),
  last_login_at  TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_users_email ON users (lower(email));

CREATE TABLE distributor_profiles (
  user_id             BIGINT PRIMARY KEY REFERENCES users(id),
  company_name        TEXT NOT NULL,            -- company or individual name
  representative_name TEXT NOT NULL,
  tax_code            TEXT NOT NULL UNIQUE CHECK (tax_code ~ '^[0-9-]+$'),
  approval_status     TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
                      CHECK (approval_status IN ('PENDING_APPROVAL','ACTIVE','REJECTED')),
  rejection_reason    TEXT,
  reviewed_by         BIGINT REFERENCES users(id),
  reviewed_at         TIMESTAMPTZ,
  CHECK (approval_status <> 'REJECTED' OR rejection_reason IS NOT NULL)
);

CREATE TABLE login_attempts (                   -- no foreign key on email on purpose
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email        TEXT NOT NULL,
  ip_address   INET,
  succeeded    BOOLEAN NOT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_login_attempts ON login_attempts (lower(email), attempted_at DESC);

CREATE TABLE sessions (                         -- one row per JWT; jti is the token id
  jti         TEXT PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  remember_me BOOLEAN NOT NULL DEFAULT FALSE,   -- 24 hours, or 30 days when TRUE
  issued_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,                      -- set by logout (UC24)
  CHECK (expires_at > issued_at)
);
CREATE INDEX ix_sessions_user   ON sessions (user_id);
CREATE INDEX ix_sessions_expiry ON sessions (expires_at);