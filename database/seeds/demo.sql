-- SCRUM-84 / CH-67. Run with demo.mjs after applying SCRUM-51 migrations.
DO $seed$
DECLARE
  local_day date := (transaction_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  passwords jsonb := current_setting('cinehub_demo.passwords')::jsonb;
  -- Public Supabase Storage bucket that holds the posters of the demo films. It is outside the
  -- database, so it survives a reset; demo.mjs can point somewhere else.
  poster_base text := COALESCE(NULLIF(current_setting('cinehub_demo.poster_base', true), ''),
    'https://yahjzlyqchwrqmbpljvk.supabase.co/storage/v1/object/public/posters/');
  account record;
  room record;
  movie record;
  admin_id bigint;
  demo_distributor_id bigint;
  room_key bigint;
  layout_key bigint;
  movie_key bigint;
  showing_ids bigint[] := '{}';
  show_key bigint;
  clean_min integer;
  slot timestamptz;
  demo_day date;
  duration_minutes integer;
BEGIN
  PERFORM pg_advisory_xact_lock(84, 67);

  FOR account IN SELECT * FROM (VALUES
    ('admin', 'ADMIN', 'Demo Administrator'),
    ('customer-a', 'CUSTOMER', 'Demo Customer A'),
    ('customer-b', 'CUSTOMER', 'Demo Customer B'),
    ('distributor', 'DISTRIBUTOR', 'Demo Distributor')
  ) AS a(login, role, full_name)
  LOOP
    INSERT INTO users (role, full_name, email, password_hash, status)
    VALUES (account.role, account.full_name, account.login || '@scrum84.example.test',
            passwords ->> account.login, 'ACTIVE')
    ON CONFLICT (lower(email)) DO NOTHING;

    IF NOT EXISTS (SELECT 1 FROM users u
       WHERE lower(u.email) = account.login || '@scrum84.example.test'
         AND u.role = account.role AND u.status = 'ACTIVE'
         AND u.full_name = account.full_name) THEN
      RAISE EXCEPTION 'Existing demo account has conflicting role, name or status: %', account.login;
    END IF;
  END LOOP;

  SELECT id INTO STRICT admin_id FROM users WHERE lower(email) = 'admin@scrum84.example.test';
  SELECT id INTO STRICT demo_distributor_id FROM users WHERE lower(email) = 'distributor@scrum84.example.test';
  INSERT INTO distributor_profiles (user_id, company_name, representative_name, tax_code,
                                    approval_status, reviewed_by, reviewed_at)
  VALUES (demo_distributor_id, 'CineHub Demo Distribution', 'Demo Distributor', '0000000084',
          'ACTIVE', admin_id, transaction_timestamp())
  ON CONFLICT (user_id) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM distributor_profiles
                 WHERE user_id = demo_distributor_id AND approval_status = 'ACTIVE') THEN
    RAISE EXCEPTION 'Existing demo distributor profile is not active';
  END IF;

  INSERT INTO system_settings (key, value, description) VALUES
    ('cleaning_minutes', '15', 'Cleaning time between showtimes'),
    ('hold_minutes', '10', 'Seat hold duration'),
    ('max_seats_per_booking', '8', 'Seat units per booking'),
    ('cancel_before_hours', '2', 'Cancellation cutoff before showtime')
  ON CONFLICT (key) DO NOTHING;
  SELECT value::int INTO STRICT clean_min FROM system_settings WHERE key = 'cleaning_minutes';

  INSERT INTO seat_types (code, name) VALUES
    ('STANDARD', 'Standard Seat'), ('VIP', 'VIP Seat'), ('COUPLE', 'Couple Seat')
  ON CONFLICT (code) DO NOTHING;
  INSERT INTO seat_type_prices (seat_type_id, price, effective_from, created_by)
  SELECT t.id, p.price, transaction_timestamp(), admin_id
  FROM (VALUES ('STANDARD', 90000), ('VIP', 120000), ('COUPLE', 200000)) AS p(code, price)
  JOIN seat_types t ON t.code = p.code
  WHERE NOT EXISTS (SELECT 1 FROM seat_type_prices existing
                    WHERE existing.seat_type_id = t.id
                      AND existing.effective_from <= transaction_timestamp())
  ON CONFLICT (seat_type_id, effective_from) DO NOTHING;

  -- Film metadata from the public catalogue. Dune uses the Vietnam re-release date.
  FOR movie IN SELECT * FROM (VALUES
    (1, 'Ebenezer Phép Màu Đêm Giáng Sinh', ARRAY['Thần Thoại'], 116, DATE '2026-11-13', 'ebenezer.jpg'),
    (2, 'Thám Tử Siêu Mông: Ngôi Sao Và Mặt Trăng', ARRAY['Hoạt hình'], 77, DATE '2026-11-13', 'tham-tu-sieu-mong.jpg'),
    (3, 'Dune: Hành Tinh Cát – Phần Một', ARRAY['Hành Động', 'Khoa Học Viễn Tưởng'], 165, DATE '2026-11-13', 'dune-phan-mot.jpg'),
    (4, 'Đấu Trường Sinh Tử: Bình Minh Ngày Chiêu Quân', ARRAY['Hành Động', 'Giả Tưởng'], 158, DATE '2026-11-20', 'dau-truong-sinh-tu.jpg'),
    (5, 'Amrum', ARRAY['Tâm Lý', 'Lịch Sử'], 93, DATE '2026-11-24', 'amrum.jpg'),
    (6, 'Mẹ Mìn: Giao Kèo Với Quỷ', ARRAY['Tâm Lý', 'Hồi Hộp', 'Bí Ẩn'], 112, DATE '2026-11-27', 'me-min.jpg')
  ) AS m(position, title, genres, minutes, source_release_date, poster_file) ORDER BY position
  LOOP
    movie_key := NULL;
    SELECT id INTO movie_key FROM movies
    WHERE movies.distributor_id = demo_distributor_id AND title = movie.title;
    IF movie_key IS NULL THEN
      INSERT INTO movies (distributor_id, title, synopsis, duration_min, release_date,
                          status, reviewed_by, reviewed_at)
      VALUES (demo_distributor_id, movie.title, 'CineHub booking demo fixture: ' || movie.title,
              movie.minutes,
              CASE WHEN movie.position <= 3 THEN LEAST(movie.source_release_date, local_day)
                   ELSE GREATEST(movie.source_release_date, local_day + 8) END,
              'APPROVED', admin_id,
              transaction_timestamp())
      RETURNING id INTO movie_key;
    ELSIF NOT EXISTS (SELECT 1 FROM movies WHERE id = movie_key AND status = 'APPROVED') THEN
      RAISE EXCEPTION 'Existing demo movie is not approved: %', movie.title;
    ELSIF movie.position > 3 THEN
      -- Keep the unbooked Coming Soon fixtures in the future across demo weeks.
      UPDATE movies SET release_date = GREATEST(movie.source_release_date, local_day + 8),
          updated_at = transaction_timestamp()
      WHERE id = movie_key AND release_date <= local_day
        AND NOT EXISTS (SELECT 1 FROM showtimes WHERE movie_id = movie_key);
    END IF;

    -- Films are matched by title, never by id, so a reset database gets the same posters. Only an
    -- empty poster or the same file in another bucket is written: an uploaded poster is kept.
    UPDATE movies SET poster_path = poster_base || movie.poster_file,
        updated_at = transaction_timestamp()
    WHERE id = movie_key
      AND poster_path IS DISTINCT FROM poster_base || movie.poster_file
      AND (poster_path IS NULL
           OR poster_path LIKE '%/storage/v1/object/public/posters/' || movie.poster_file);

    INSERT INTO genres (name) SELECT unnest(movie.genres) ON CONFLICT (name) DO NOTHING;
    INSERT INTO movie_genres (movie_id, genre_id)
    SELECT movie_key, id FROM genres WHERE name = ANY(movie.genres) ON CONFLICT DO NOTHING;
    IF movie.position <= 3 THEN
      showing_ids := array_append(showing_ids, movie_key);
    END IF;
  END LOOP;

  FOR room IN SELECT * FROM (VALUES (0, 'Demo R1', '2D', time '14:00'),
                                   (1, 'Demo R2', 'IMAX', time '18:30'))
     AS r(position, name, screen_type, starts_at)
  LOOP
    INSERT INTO rooms (name, screen_type, grid_rows, grid_cols, status)
    VALUES (room.name, room.screen_type, 3, 6, 'ACTIVE') ON CONFLICT (name) DO NOTHING;
    SELECT id INTO STRICT room_key FROM rooms
    WHERE name = room.name AND status = 'ACTIVE' AND grid_rows = 3 AND grid_cols = 6
      AND screen_type = room.screen_type;

    INSERT INTO room_seat_layouts (room_id, version, grid_rows, grid_cols, is_current, created_by)
    VALUES (room_key, 1, 3, 6, TRUE, admin_id)
    ON CONFLICT (room_id, version) DO NOTHING;
    SELECT id INTO STRICT layout_key FROM room_seat_layouts
    WHERE room_id = room_key AND is_current;

    INSERT INTO seats (room_id, layout_id, row_label, seat_number, seat_type_id, grid_row, grid_col, col_span)
    SELECT room_key, layout_key, layout.label, col, t.id, layout.grid_row,
           (col - 1) * layout.span + 1, layout.span
    FROM (VALUES ('A', 1, 'STANDARD', 6, 1), ('B', 2, 'VIP', 6, 1), ('C', 3, 'COUPLE', 3, 2))
           AS layout(label, grid_row, code, units, span)
    JOIN seat_types t ON t.code = layout.code
    CROSS JOIN LATERAL generate_series(1, layout.units) AS cols(col)
    ON CONFLICT (room_id, row_label, seat_number) WHERE is_active DO NOTHING;

    -- The absolute day determines the film so the overlapping part of two runs is stable.
    FOR demo_day IN SELECT local_day + n FROM generate_series(1, 7) AS days(n)
    LOOP
      movie_key := showing_ids[1 + ((demo_day - date '2000-01-01' + room.position) % 3)];
      SELECT duration_min INTO STRICT duration_minutes FROM movies WHERE id = movie_key;
      slot := (demo_day + room.starts_at) AT TIME ZONE 'Asia/Ho_Chi_Minh';
      show_key := NULL;
      SELECT id INTO show_key FROM showtimes
      WHERE room_id = room_key AND start_time = slot AND movie_id = movie_key AND status = 'SCHEDULED';

      IF show_key IS NULL THEN
        INSERT INTO showtimes (movie_id, room_id, layout_id, start_time, cleaning_minutes, end_time, status, created_by)
        VALUES (movie_key, room_key, layout_key, slot, clean_min,
                slot + make_interval(mins => duration_minutes + clean_min), 'SCHEDULED', admin_id)
        RETURNING id INTO show_key;
        INSERT INTO showtime_seat_inventory (showtime_id, seat_id, state)
        SELECT show_key, id, 'AVAILABLE' FROM seats
        WHERE room_id = room_key AND layout_id = layout_key AND NOT is_blocked
        ON CONFLICT (showtime_id, seat_id) DO NOTHING;
      END IF;
    END LOOP;
  END LOOP;
END;
$seed$;
