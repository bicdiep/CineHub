-- CineHub v1.3 | 009 | Room Seat Layout Revisions (UC17, SCRUM-122)
-- Supports immutable seat-layout revisions per room so saving a new layout never
-- alters existing showtimes or historical tickets while keeping current seats indexed.
-- (008 is reserved for AI usage quotas in SCRUM-118.)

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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_seats_layout_room') THEN
    ALTER TABLE seats
      ADD CONSTRAINT fk_seats_layout_room
      FOREIGN KEY (layout_id, room_id) REFERENCES room_seat_layouts(id, room_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_showtimes_layout_room') THEN
    ALTER TABLE showtimes
      ADD CONSTRAINT fk_showtimes_layout_room
      FOREIGN KEY (layout_id, room_id) REFERENCES room_seat_layouts(id, room_id);
  END IF;
END
$$;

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

-- Idempotent backfill for existing seeded rooms, active seats, and showtimes.
-- Only active seats (s.is_active) are attached to v1 so soft-deleted legacy seats are never resurrected.
INSERT INTO room_seat_layouts (room_id, version, grid_rows, grid_cols, is_current)
SELECT r.id, 1, r.grid_rows, r.grid_cols, TRUE
  FROM rooms r
 WHERE NOT EXISTS (SELECT 1 FROM room_seat_layouts l WHERE l.room_id = r.id);

UPDATE seats s
   SET layout_id = l.id
  FROM room_seat_layouts l
 WHERE l.room_id = s.room_id AND l.is_current AND s.is_active AND s.layout_id IS NULL;

UPDATE showtimes sh
   SET layout_id = l.id
  FROM room_seat_layouts l
 WHERE l.room_id = sh.room_id AND l.is_current AND sh.layout_id IS NULL;
