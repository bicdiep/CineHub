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
