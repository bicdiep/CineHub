-- Test fixture: isolated subset of db/migrations 001, 002, 005 and 008 for ai-assistant tests.
-- Excludes CREATE EXTENSION (only scheduling needs btree_gist).
CREATE TABLE users (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role           TEXT NOT NULL CHECK (role IN ('CUSTOMER','DISTRIBUTOR','ADMIN')),
  full_name      TEXT NOT NULL,
  email          TEXT NOT NULL,
  phone          TEXT CHECK (phone ~ '^0[0-9]{9}$'),
  password_hash  TEXT NOT NULL,
  avatar_path    TEXT,
  status         TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','BANNED')),
  last_login_at  TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_users_email ON users (lower(email));

CREATE TABLE distributor_profiles (
  user_id             BIGINT PRIMARY KEY REFERENCES users(id),
  company_name        TEXT NOT NULL,
  representative_name TEXT NOT NULL,
  tax_code            TEXT NOT NULL UNIQUE CHECK (tax_code ~ '^[0-9-]+$'),
  approval_status     TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
                      CHECK (approval_status IN ('PENDING_APPROVAL','ACTIVE','REJECTED')),
  rejection_reason    TEXT,
  reviewed_by         BIGINT REFERENCES users(id),
  reviewed_at         TIMESTAMPTZ,
  CHECK (approval_status <> 'REJECTED' OR rejection_reason IS NOT NULL)
);

CREATE TABLE login_attempts (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email        TEXT NOT NULL,
  ip_address   INET,
  succeeded    BOOLEAN NOT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_login_attempts ON login_attempts (lower(email), attempted_at DESC);

CREATE TABLE sessions (
  jti         TEXT PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  remember_me BOOLEAN NOT NULL DEFAULT FALSE,
  issued_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  CHECK (expires_at > issued_at)
);
CREATE INDEX ix_sessions_user   ON sessions (user_id);
CREATE INDEX ix_sessions_expiry ON sessions (expires_at);

CREATE TABLE genres (
  id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE movies (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  distributor_id   BIGINT NOT NULL REFERENCES users(id),
  title            TEXT NOT NULL,
  synopsis         TEXT NOT NULL,
  duration_min     INTEGER NOT NULL CHECK (duration_min > 0),
  release_date     DATE NOT NULL,
  poster_path      TEXT,
  trailer_url      TEXT,
  status           TEXT NOT NULL DEFAULT 'DRAFT'
                   CHECK (status IN ('DRAFT','PENDING','APPROVED','REJECTED')),
  rejection_reason TEXT,
  reviewed_by      BIGINT REFERENCES users(id),
  reviewed_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (distributor_id, title, release_date),
  CHECK (status <> 'REJECTED' OR rejection_reason IS NOT NULL)
);
CREATE INDEX ix_movies_status      ON movies (status);
CREATE INDEX ix_movies_distributor ON movies (distributor_id);

CREATE TABLE movie_genres (
  movie_id BIGINT REFERENCES movies(id) ON DELETE CASCADE,
  genre_id BIGINT REFERENCES genres(id),
  PRIMARY KEY (movie_id, genre_id)
);

CREATE TABLE user_genre_preferences (
  user_id  BIGINT REFERENCES users(id) ON DELETE CASCADE,
  genre_id BIGINT REFERENCES genres(id),
  PRIMARY KEY (user_id, genre_id)
);

CREATE TABLE ai_summaries (
  movie_id     BIGINT PRIMARY KEY REFERENCES movies(id),
  context_hash TEXT NOT NULL,
  summary      TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ai_suggestions (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  input_hash   TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  CHECK (expires_at > generated_at)
);

CREATE TABLE ai_suggestion_items (
  suggestion_id BIGINT NOT NULL REFERENCES ai_suggestions(id) ON DELETE CASCADE,
  rank          INTEGER NOT NULL CHECK (rank BETWEEN 1 AND 5),
  movie_id      BIGINT NOT NULL REFERENCES movies(id),
  reason        TEXT NOT NULL,
  PRIMARY KEY (suggestion_id, rank),
  UNIQUE (suggestion_id, movie_id)
);

CREATE TABLE ai_generations (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('SUMMARY','SUGGESTIONS')),
  scope_id         BIGINT NOT NULL,
  context_hash     TEXT NOT NULL,
  generation_token UUID NOT NULL DEFAULT gen_random_uuid(),
  state            TEXT NOT NULL DEFAULT 'RUNNING'
                   CHECK (state IN ('RUNNING','ACCEPTED','FAILED','TIMED_OUT','SUPERSEDED')),
  started_at       TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  deadline_at      TIMESTAMPTZ NOT NULL,
  lease_expires_at TIMESTAMPTZ NOT NULL,
  finished_at      TIMESTAMPTZ,
  CHECK (lease_expires_at >= started_at)
);
CREATE UNIQUE INDEX ux_ai_generation_running
  ON ai_generations (kind, scope_id, context_hash) WHERE state = 'RUNNING';

CREATE TABLE ai_usage_daily (
  usage_date DATE NOT NULL,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  call_count INTEGER NOT NULL DEFAULT 0 CHECK (call_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (usage_date, user_id)
);
CREATE INDEX ix_ai_usage_daily_date ON ai_usage_daily (usage_date);
