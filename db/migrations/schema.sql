-- CineHub physical schema v1.3. Target: PostgreSQL 18.
-- Aligned with SCRUM-21, UCS v1.2, Vision v1.3. Generated from db/migrations/001-010.
-- For a clean database only. Use db/migrations/ for versioned, ordered runs.
BEGIN;

-- CineHub v1.3 | 001 | Extensions and Accounts (UC01-UC03, UC15, UC24)
CREATE EXTENSION IF NOT EXISTS btree_gist;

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

-- CineHub v1.3 | 002 | Catalogue and Distributor Portal (UC04-UC06, UC11-UC13, UC16)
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
  poster_path      TEXT,                        -- JPG or PNG up to 5 MB, on the server
  trailer_url      TEXT,                        -- a link, never an uploaded file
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

CREATE TABLE user_genre_preferences (           -- UC03, UC23
  user_id  BIGINT REFERENCES users(id) ON DELETE CASCADE,
  genre_id BIGINT REFERENCES genres(id),
  PRIMARY KEY (user_id, genre_id)
);

-- CineHub v1.3 | 003 | Cinema and Scheduling (UC17-UC20, UC26, UC27)
CREATE TABLE rooms (                            -- rooms are deactivated, never deleted
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  screen_type TEXT NOT NULL CHECK (screen_type IN ('2D','3D','IMAX')),
  grid_rows   INTEGER NOT NULL CHECK (grid_rows > 0),
  grid_cols   INTEGER NOT NULL CHECK (grid_cols > 0),
  status      TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE seat_types (                       -- the ticket type is the seat type
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE CHECK (code IN ('STANDARD','VIP','COUPLE')),
  name        TEXT NOT NULL,
  description TEXT
);

CREATE TABLE seat_type_prices (                 -- price history (UC18); never overwritten
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seat_type_id   BIGINT NOT NULL REFERENCES seat_types(id),
  price          BIGINT NOT NULL CHECK (price >= 0),   -- amount; currency per NFR10
  effective_from TIMESTAMPTZ NOT NULL,
  created_by     BIGINT REFERENCES users(id),          -- NULL = system seed
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (seat_type_id, effective_from)
);

CREATE TABLE seats (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id      BIGINT NOT NULL REFERENCES rooms(id),
  row_label    TEXT NOT NULL,
  seat_number  INTEGER NOT NULL,
  seat_type_id BIGINT NOT NULL REFERENCES seat_types(id),
  grid_row     INTEGER NOT NULL,
  grid_col     INTEGER NOT NULL,
  col_span     INTEGER NOT NULL DEFAULT 1 CHECK (col_span IN (1,2)),  -- 2 = couple seat
  is_blocked   BOOLEAN NOT NULL DEFAULT FALSE,  -- blocked place: shown, never sold
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,   -- soft delete keeps old tickets valid
  UNIQUE (room_id, row_label, seat_number),
  UNIQUE (room_id, grid_row, grid_col)
);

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
  request_id       BIGINT REFERENCES showtime_requests(id),  -- NULL: scheduled directly
  start_time       TIMESTAMPTZ NOT NULL,
  cleaning_minutes INTEGER NOT NULL CHECK (cleaning_minutes >= 0),  -- value applied
  end_time         TIMESTAMPTZ NOT NULL,        -- start + duration + cleaning_minutes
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
  EXCLUDE USING gist (room_id WITH =, tstzrange(start_time, end_time, '[)') WITH &&)
    WHERE (status = 'SCHEDULED')
);
CREATE INDEX ix_showtimes_movie_start ON showtimes (movie_id, start_time);

-- CineHub v1.3 | 004 | Booking and Ticketing (UC07-UC10)
CREATE TABLE holds (                            -- one header per seat selection
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  showtime_id BIGINT NOT NULL REFERENCES showtimes(id),
  user_id     BIGINT NOT NULL REFERENCES users(id),
  session_id  TEXT NOT NULL REFERENCES sessions(jti),
  status      TEXT NOT NULL DEFAULT 'ACTIVE'
              CHECK (status IN ('ACTIVE','EXPIRED','RELEASED','CONVERTED')),
  expires_at  TIMESTAMPTZ NOT NULL,             -- post-lock clock_timestamp() + hold_minutes; no cap at showtime start
  created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  closed_at   TIMESTAMPTZ,
  UNIQUE (id, showtime_id)
);
-- No one-active-hold index: holds are independent until the policy of DB-01 is confirmed.
CREATE INDEX ix_holds_expiry  ON holds (expires_at) WHERE status = 'ACTIVE';
CREATE INDEX ix_holds_session ON holds (session_id) WHERE status = 'ACTIVE';

CREATE TABLE hold_items (                       -- 1 to 8 rows per hold (checked in the service)
  hold_id      BIGINT NOT NULL REFERENCES holds(id),
  seat_id      BIGINT NOT NULL REFERENCES seats(id),
  seat_type_id BIGINT NOT NULL REFERENCES seat_types(id),
  unit_price   BIGINT NOT NULL CHECK (unit_price >= 0),   -- price snapshot at hold time
  PRIMARY KEY (hold_id, seat_id)
);

CREATE TABLE bookings (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_code TEXT NOT NULL UNIQUE,
  hold_id      BIGINT NOT NULL UNIQUE,          -- a hold becomes at most one booking
  user_id      BIGINT NOT NULL REFERENCES users(id),
  showtime_id  BIGINT NOT NULL REFERENCES showtimes(id),
  status       TEXT NOT NULL DEFAULT 'VALID' CHECK (status IN ('VALID','CANCELLED')),
  total_amount BIGINT NOT NULL CHECK (total_amount >= 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at TIMESTAMPTZ,
  UNIQUE (id, showtime_id),
  FOREIGN KEY (hold_id, showtime_id) REFERENCES holds (id, showtime_id),
  CHECK (status <> 'CANCELLED' OR cancelled_at IS NOT NULL)
);
CREATE INDEX ix_bookings_user ON bookings (user_id, created_at DESC);

CREATE TABLE showtime_seat_inventory (          -- authoritative seat state per showtime
  showtime_id BIGINT NOT NULL REFERENCES showtimes(id),
  seat_id     BIGINT NOT NULL REFERENCES seats(id),
  state       TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (state IN ('AVAILABLE','HELD','SOLD')),
  hold_id     BIGINT,
  booking_id  BIGINT,
  expires_at  TIMESTAMPTZ,
  PRIMARY KEY (showtime_id, seat_id),
  FOREIGN KEY (hold_id, showtime_id)    REFERENCES holds (id, showtime_id),
  FOREIGN KEY (booking_id, showtime_id) REFERENCES bookings (id, showtime_id),
  CHECK (
    (state = 'AVAILABLE' AND hold_id IS NULL     AND booking_id IS NULL     AND expires_at IS NULL) OR
    (state = 'HELD'      AND hold_id IS NOT NULL AND booking_id IS NULL     AND expires_at IS NOT NULL) OR
    (state = 'SOLD'      AND booking_id IS NOT NULL AND hold_id IS NULL     AND expires_at IS NULL))
);
CREATE INDEX ix_inventory_hold    ON showtime_seat_inventory (hold_id)    WHERE hold_id IS NOT NULL;
CREATE INDEX ix_inventory_booking ON showtime_seat_inventory (booking_id) WHERE booking_id IS NOT NULL;

CREATE TABLE tickets (                          -- one ticket and one QR code per seat
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id   BIGINT NOT NULL,
  showtime_id  BIGINT NOT NULL,                 -- repeated on purpose (needed by the partial unique index)
  seat_id      BIGINT NOT NULL REFERENCES seats(id),
  seat_type_id BIGINT NOT NULL REFERENCES seat_types(id),
  unit_price   BIGINT NOT NULL CHECK (unit_price >= 0),   -- price snapshot at purchase
  qr_code      TEXT NOT NULL UNIQUE,
  status       TEXT NOT NULL DEFAULT 'VALID' CHECK (status IN ('VALID','CANCELLED')),
  FOREIGN KEY (booking_id, showtime_id) REFERENCES bookings (id, showtime_id)
);
CREATE UNIQUE INDEX ux_ticket_seat_valid ON tickets (showtime_id, seat_id) WHERE status = 'VALID';
CREATE INDEX ix_tickets_booking ON tickets (booking_id);

CREATE TABLE payments (                         -- simulated; one attempt ends a hold
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  showtime_id BIGINT NOT NULL REFERENCES showtimes(id),
  hold_id     BIGINT NOT NULL UNIQUE REFERENCES holds(id),
  booking_id  BIGINT UNIQUE REFERENCES bookings(id),      -- NULL on Failure or Cancelled
  amount      BIGINT NOT NULL CHECK (amount >= 0),
  method      TEXT NOT NULL DEFAULT 'SIMULATED',
  status      TEXT NOT NULL CHECK (status IN ('SUCCESS','FAILURE','CANCELLED')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'SUCCESS' OR booking_id IS NOT NULL)
);

CREATE TABLE refunds (                          -- simulated; amount rule is an open decision
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id BIGINT NOT NULL UNIQUE REFERENCES payments(id),
  booking_id BIGINT NOT NULL UNIQUE REFERENCES bookings(id),
  amount     BIGINT NOT NULL CHECK (amount >= 0),
  status     TEXT NOT NULL CHECK (status IN ('PENDING','COMPLETED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE request_receipts (                 -- idempotency receipts
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id),
  operation       TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  payload_hash    TEXT NOT NULL,                -- hash of the canonical payload
  status_code     INTEGER,
  response        JSONB,
  resource_type   TEXT,
  resource_id     BIGINT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  completed_at    TIMESTAMPTZ,
  UNIQUE (user_id, operation, idempotency_key)
);

-- CineHub v1.3 | 005 | AI Assistant (UC22, UC23)
CREATE TABLE ai_summaries (                     -- shared spoiler-free summary
  movie_id     BIGINT PRIMARY KEY REFERENCES movies(id),
  context_hash TEXT NOT NULL,                   -- synopsis, language, generation and validation version
  summary      TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ai_suggestions (                   -- one current list per customer
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  input_hash   TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,            -- generated_at + ai_suggestion_ttl_hours; reads never extend it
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

CREATE TABLE ai_generations (                   -- coordination only; never holds accepted output
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('SUMMARY','SUGGESTIONS')),
  scope_id         BIGINT NOT NULL,             -- movie id (SUMMARY) or user id (SUGGESTIONS)
  context_hash     TEXT NOT NULL,
  generation_token UUID NOT NULL DEFAULT gen_random_uuid(),
  state            TEXT NOT NULL DEFAULT 'RUNNING'
                   CHECK (state IN ('RUNNING','ACCEPTED','FAILED','TIMED_OUT','SUPERSEDED')),
  failure_reason   TEXT,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  deadline_at      TIMESTAMPTZ NOT NULL,        -- started_at + ai_timeout_seconds; joining never renews
  lease_expires_at TIMESTAMPTZ NOT NULL,        -- started_at + ai_generation_lease_seconds
  finished_at      TIMESTAMPTZ,
  CHECK (lease_expires_at >= started_at),
  CONSTRAINT chk_ai_generations_failure_reason CHECK (
    failure_reason IS NULL OR failure_reason IN (
      'PROVIDER_ERROR',
      'TIMED_OUT',
      'INVALID_OUTPUT',
      'QUOTA_REJECTED',
      'STORAGE_ERROR',
      'MOVIE_UNPUBLISHED'
    )
  )
);
CREATE UNIQUE INDEX ux_ai_generation_running
  ON ai_generations (kind, scope_id, context_hash) WHERE state = 'RUNNING';

-- CineHub v1.3 | 006 | Shared supporting storage: notifications and audit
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

-- CineHub v1.3 | 007 | Reference seed (no credentials). Safe to re-run.
-- The administrator account is created by a seed script that reads the initial
-- password from server configuration and stores only its bcrypt hash. Never commit a hash.
INSERT INTO system_settings (key, value, description) VALUES
  ('cleaning_minutes','15','Cleaning time between two showtimes in a room'),
  ('hold_minutes','10','Seat hold duration'),
  ('max_seats_per_booking','8','Units per booking; a Couple seat counts as one'),
  ('cancel_before_hours','2','Booking can be cancelled at least this long before the showtime'),
  ('ai_summary_max_words','150','Confirmed in UCS v1.1 (November 2nd planning meeting)'),
  ('ai_timeout_seconds','10','Confirmed in UCS v1.1 (November 2nd planning meeting)'),
  ('ai_suggestion_count','5','Confirmed in UCS v1.1 (November 2nd planning meeting)'),
  ('ai_suggestion_ttl_hours','6','Confirmed in UCS v1.1 (November 2nd planning meeting)'),
  ('ai_generation_lease_seconds','30','Operational default to validate')
ON CONFLICT (key) DO NOTHING;

INSERT INTO seat_types (code, name, description) VALUES
  ('STANDARD','Standard Seat','Single seat'),
  ('VIP','VIP Seat','Premium single seat'),
  ('COUPLE','Couple Seat','Double-width seat for two viewers; one unit and one ticket')
ON CONFLICT (code) DO NOTHING;

-- Demo prices only; currency and format are NFR10 decisions.
INSERT INTO seat_type_prices (seat_type_id, price, effective_from)
SELECT id,
       CASE code WHEN 'STANDARD' THEN 90000 WHEN 'VIP' THEN 120000 ELSE 200000 END,
       '2026-01-01 00:00:00+00'
FROM seat_types
ON CONFLICT (seat_type_id, effective_from) DO NOTHING;

-- CineHub v1.3 | 008 | AI daily usage quota tracking & failure cooldown (NFR7, UC22, UC23)
CREATE TABLE ai_usage_daily (
  usage_date DATE NOT NULL,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  call_count INTEGER NOT NULL DEFAULT 0 CHECK (call_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (usage_date, user_id)
);
CREATE INDEX ix_ai_usage_daily_date ON ai_usage_daily (usage_date);

CREATE INDEX ix_ai_generations_cooldown
  ON ai_generations (kind, scope_id, context_hash, finished_at DESC)
  WHERE state IN ('FAILED', 'TIMED_OUT')
    AND failure_reason IN ('PROVIDER_ERROR', 'TIMED_OUT', 'INVALID_OUTPUT');

-- CineHub v1.3 | 009 | Room Seat Layout Revisions (UC17, SCRUM-122)
CREATE TABLE IF NOT EXISTS room_seat_layouts (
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
CREATE UNIQUE INDEX IF NOT EXISTS ux_rooms_name_ci
  ON rooms (lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS ux_room_seat_layouts_current
  ON room_seat_layouts (room_id) WHERE is_current;

ALTER TABLE seats
  ADD COLUMN IF NOT EXISTS layout_id BIGINT REFERENCES room_seat_layouts(id);
ALTER TABLE showtimes
  ADD COLUMN IF NOT EXISTS layout_id BIGINT REFERENCES room_seat_layouts(id);
ALTER TABLE seats
  ADD CONSTRAINT fk_seats_layout_room
  FOREIGN KEY (layout_id, room_id) REFERENCES room_seat_layouts(id, room_id);
ALTER TABLE showtimes
  ADD CONSTRAINT fk_showtimes_layout_room
  FOREIGN KEY (layout_id, room_id) REFERENCES room_seat_layouts(id, room_id);

ALTER TABLE seats DROP CONSTRAINT IF EXISTS seats_room_id_row_label_seat_number_key;
ALTER TABLE seats DROP CONSTRAINT IF EXISTS seats_room_id_grid_row_grid_col_key;

CREATE UNIQUE INDEX IF NOT EXISTS ux_seats_active_label
  ON seats (room_id, row_label, seat_number) WHERE is_active;
CREATE UNIQUE INDEX IF NOT EXISTS ux_seats_active_grid
  ON seats (room_id, grid_row, grid_col) WHERE is_active;
CREATE UNIQUE INDEX IF NOT EXISTS ux_seats_layout_label
  ON seats (layout_id, row_label, seat_number) WHERE layout_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_seats_layout_grid
  ON seats (layout_id, grid_row, grid_col) WHERE layout_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_seats_layout ON seats (layout_id) WHERE layout_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_showtimes_layout ON showtimes (layout_id) WHERE layout_id IS NOT NULL;

-- CineHub v1.3 | 010 | Movie Submission Fields & Title Uniqueness (UC11, SCRUM-116)
ALTER TABLE movies
  ADD COLUMN IF NOT EXISTS age_rating TEXT NOT NULL DEFAULT 'P'
  CHECK (age_rating IN ('P', 'T13', 'T16', 'T18'));

ALTER TABLE movies
  ALTER COLUMN release_date SET DEFAULT CURRENT_DATE;

CREATE UNIQUE INDEX IF NOT EXISTS ux_movies_distributor_title
  ON movies (distributor_id, lower(btrim(title)));

-- CineHub v1.3 | 011 | Avatar kept in the database (UC03)
-- Avatars used to be files on the disk of the machine running the API (users.avatar_path), so they
-- were lost on redeploy and missing on any other machine sharing the database. The image bytes now
-- live in users, next to the account, and are served to everyone by GET /api/v1/profile/avatar/:userId.
-- avatar_version changes on every upload and is used by the client as a cache buster.
-- avatar_path is no longer written or read; it is kept only so that this migration is additive.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS avatar_data    BYTEA,
  ADD COLUMN IF NOT EXISTS avatar_mime    TEXT
    CHECK (avatar_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  ADD COLUMN IF NOT EXISTS avatar_version TEXT;

ALTER TABLE users
  ADD CONSTRAINT ck_users_avatar_complete CHECK (
    (avatar_data IS NULL AND avatar_mime IS NULL AND avatar_version IS NULL)
    OR (avatar_data IS NOT NULL AND avatar_mime IS NOT NULL AND avatar_version IS NOT NULL)
  );

COMMIT;
