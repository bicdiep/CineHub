-- Test fixture: subset of db/migrations 001, 002, 003, 006, 009, 010 for UC19 showtime request
-- review tests (SCRUM-137). Omits CREATE EXTENSION btree_gist and EXCLUDE USING gist so isolated
-- schema tests need no superuser privileges while preserving all business constraints.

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
  age_rating       TEXT NOT NULL DEFAULT 'P' CHECK (age_rating IN ('P','T13','T16','T18')),
  release_date     DATE NOT NULL DEFAULT CURRENT_DATE,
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
CREATE UNIQUE INDEX ux_movies_distributor_title ON movies (distributor_id, lower(btrim(title)));

CREATE TABLE movie_genres (
  movie_id BIGINT REFERENCES movies(id) ON DELETE CASCADE,
  genre_id BIGINT REFERENCES genres(id),
  PRIMARY KEY (movie_id, genre_id)
);

CREATE TABLE rooms (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  screen_type TEXT NOT NULL CHECK (screen_type IN ('2D','3D','IMAX')),
  grid_rows   INTEGER NOT NULL CHECK (grid_rows > 0),
  grid_cols   INTEGER NOT NULL CHECK (grid_cols > 0),
  status      TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE'))
);
CREATE UNIQUE INDEX ux_rooms_name_ci ON rooms (lower(btrim(name)));

CREATE TABLE room_seat_layouts (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id    BIGINT NOT NULL REFERENCES rooms(id),
  version    INTEGER NOT NULL CHECK (version > 0),
  grid_rows  INTEGER NOT NULL CHECK (grid_rows > 0),
  grid_cols  INTEGER NOT NULL CHECK (grid_cols > 0),
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_id, version),
  UNIQUE (id, room_id)
);
CREATE UNIQUE INDEX ux_room_seat_layouts_current ON room_seat_layouts (room_id) WHERE is_current;

CREATE TABLE system_settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  description TEXT,
  updated_by  BIGINT REFERENCES users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE showtime_requests (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movie_id         BIGINT NOT NULL REFERENCES movies(id),
  date_from        DATE NOT NULL,
  date_to          DATE NOT NULL,
  preferred_times  TEXT,
  showings_per_day INTEGER NOT NULL CHECK (showings_per_day > 0),
  notes            TEXT,
  status           TEXT NOT NULL DEFAULT 'PENDING'
                   CHECK (status IN ('PENDING','ACCEPTED','REJECTED','SCHEDULED')),
  reject_reason    TEXT,
  reviewed_by      BIGINT REFERENCES users(id),
  reviewed_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (date_to >= date_from),
  CHECK (status <> 'REJECTED' OR reject_reason IS NOT NULL)
);

CREATE TABLE showtimes (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movie_id         BIGINT NOT NULL REFERENCES movies(id),
  room_id          BIGINT NOT NULL REFERENCES rooms(id),
  layout_id        BIGINT REFERENCES room_seat_layouts(id),
  request_id       BIGINT REFERENCES showtime_requests(id),
  start_time       TIMESTAMPTZ NOT NULL,
  cleaning_minutes INTEGER NOT NULL CHECK (cleaning_minutes >= 0),
  end_time         TIMESTAMPTZ NOT NULL,
  status           TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','CANCELLED')),
  cancel_reason    TEXT,
  cancelled_by     BIGINT REFERENCES users(id),
  cancelled_at     TIMESTAMPTZ,
  created_by       BIGINT NOT NULL REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by       BIGINT REFERENCES users(id),
  updated_at       TIMESTAMPTZ,
  CHECK (end_time > start_time),
  CHECK (status <> 'CANCELLED' OR cancel_reason IS NOT NULL),
  FOREIGN KEY (layout_id, room_id) REFERENCES room_seat_layouts(id, room_id)
);
CREATE INDEX ix_showtimes_movie_start ON showtimes (movie_id, start_time);

CREATE TABLE notifications (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  type        TEXT NOT NULL,
  message     TEXT NOT NULL,
  entity_type TEXT,
  entity_id   BIGINT,
  is_read     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_notifications_user ON notifications (user_id, is_read, created_at DESC);

CREATE TABLE audit_log (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id    BIGINT NOT NULL REFERENCES users(id),
  entity_type TEXT NOT NULL,
  entity_id   BIGINT NOT NULL,
  action      TEXT NOT NULL,
  old_value   JSONB,
  new_value   JSONB,
  reason      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_entity ON audit_log (entity_type, entity_id);
