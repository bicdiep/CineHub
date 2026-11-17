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
