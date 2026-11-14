-- Isolated integration-test subset of SCRUM-51 attachment 10130.
-- NOT an initial application migration; SCRUM-51 owns the full migration.
CREATE TABLE users (id bigint PRIMARY KEY, role text NOT NULL, status text NOT NULL);
CREATE TABLE sessions (jti text PRIMARY KEY, user_id bigint REFERENCES users(id), expires_at timestamptz NOT NULL, revoked_at timestamptz);
CREATE TABLE rooms (id bigint PRIMARY KEY, status text NOT NULL);
CREATE TABLE seat_types (id bigint PRIMARY KEY, code text NOT NULL CHECK (code IN ('STANDARD','VIP','COUPLE')));
CREATE TABLE seat_type_prices (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, seat_type_id bigint REFERENCES seat_types(id), price bigint NOT NULL CHECK (price>=0), effective_from timestamptz NOT NULL, UNIQUE(seat_type_id,effective_from));
CREATE TABLE seats (id bigint PRIMARY KEY, room_id bigint REFERENCES rooms(id), seat_type_id bigint REFERENCES seat_types(id), is_active boolean NOT NULL DEFAULT true, is_blocked boolean NOT NULL DEFAULT false);
CREATE TABLE showtimes (id bigint PRIMARY KEY, room_id bigint REFERENCES rooms(id), start_time timestamptz NOT NULL, status text NOT NULL DEFAULT 'SCHEDULED');
CREATE TABLE holds (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, showtime_id bigint REFERENCES showtimes(id), user_id bigint REFERENCES users(id), session_id text REFERENCES sessions(jti), status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','EXPIRED','RELEASED','CONVERTED')), expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), closed_at timestamptz, UNIQUE(id,showtime_id));
CREATE TABLE hold_items (hold_id bigint REFERENCES holds(id), seat_id bigint REFERENCES seats(id), seat_type_id bigint REFERENCES seat_types(id), unit_price bigint NOT NULL CHECK (unit_price>=0), PRIMARY KEY(hold_id,seat_id));
CREATE TABLE bookings (id bigint PRIMARY KEY, showtime_id bigint REFERENCES showtimes(id), UNIQUE(id,showtime_id));
CREATE TABLE showtime_seat_inventory (showtime_id bigint REFERENCES showtimes(id), seat_id bigint REFERENCES seats(id), state text NOT NULL DEFAULT 'AVAILABLE', hold_id bigint, booking_id bigint, expires_at timestamptz, PRIMARY KEY(showtime_id,seat_id), FOREIGN KEY(hold_id,showtime_id) REFERENCES holds(id,showtime_id), FOREIGN KEY(booking_id,showtime_id) REFERENCES bookings(id,showtime_id), CHECK ((state='AVAILABLE' AND hold_id IS NULL AND booking_id IS NULL AND expires_at IS NULL) OR (state='HELD' AND hold_id IS NOT NULL AND booking_id IS NULL AND expires_at IS NOT NULL) OR (state='SOLD' AND hold_id IS NULL AND booking_id IS NOT NULL AND expires_at IS NULL)));
CREATE TABLE request_receipts (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id bigint REFERENCES users(id), operation text NOT NULL, idempotency_key text NOT NULL, payload_hash text NOT NULL, status_code integer, response jsonb, resource_type text, resource_id bigint, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), completed_at timestamptz, UNIQUE(user_id,operation,idempotency_key));
CREATE INDEX ix_holds_expiry ON holds(expires_at) WHERE status='ACTIVE';
CREATE INDEX ix_inventory_hold ON showtime_seat_inventory(hold_id) WHERE hold_id IS NOT NULL;
