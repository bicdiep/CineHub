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
