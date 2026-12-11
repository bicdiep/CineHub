-- SCRUM-84 / CH-67 demo data. Run with demo.mjs after applying the migrations.
-- demo.mjs passes three settings: cinehub_demo.passwords (bcrypt hashes by login, '*' for all),
-- cinehub_demo.films (movies-source.json) and cinehub_demo.posters (title -> poster URL).
DO $seed$
DECLARE
  local_day date := (transaction_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  future_days integer := CASE WHEN current_setting('cinehub_demo.build2', true) = '1' THEN 14 ELSE 7 END;
  passwords jsonb := current_setting('cinehub_demo.passwords')::jsonb;
  films jsonb := COALESCE(NULLIF(current_setting('cinehub_demo.films', true), ''), '[]')::jsonb;
  posters jsonb := COALESCE(NULLIF(current_setting('cinehub_demo.posters', true), ''), '{}')::jsonb;
  account record;
  room record;
  film jsonb;
  film_title text;
  film_status text;
  film_group text;
  film_release date;
  admin_id bigint;
  demo_distributor_id bigint;
  room_key bigint;
  layout_key bigint;
  movie_key bigint;
  showing_ids bigint[] := '{}';
  customer_ids bigint[] := '{}';
  show_key bigint;
  hold_key bigint;
  booking_key bigint;
  payment_key bigint;
  user_key bigint;
  clean_min integer;
  slot timestamptz;
  demo_day date;
  duration_minutes integer;
  show_seq integer;
  n_bookings integer;
  bought_at timestamptz;
  paid bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(84, 67);
  IF jsonb_array_length(films) = 0 THEN
    RAISE EXCEPTION 'No demo films: run this file through database/seeds/demo.mjs';
  END IF;

  -- Accounts. Re-running never changes a password or a name that already exists.
  FOR account IN SELECT * FROM (VALUES
    ('admin', 'ADMIN', 'Demo Administrator', NULL),
    ('customer-a', 'CUSTOMER', 'Demo Customer A', '0901000001'),
    ('customer-b', 'CUSTOMER', 'Demo Customer B', '0901000002'),
    ('customer-c', 'CUSTOMER', 'Demo Customer C', '0901000003'),
    ('customer-d', 'CUSTOMER', 'Demo Customer D', '0901000004'),
    ('customer-e', 'CUSTOMER', 'Demo Customer E', '0901000005'),
    ('customer-f', 'CUSTOMER', 'Demo Customer F', '0901000006'),
    ('distributor', 'DISTRIBUTOR', 'Demo Distributor', '0902000001'),
    ('distributor-pending', 'DISTRIBUTOR', 'Demo Distributor Pending', '0902000002'),
    ('distributor-rejected', 'DISTRIBUTOR', 'Demo Distributor Rejected', '0902000003')
  ) AS a(login, role, full_name, phone)
  LOOP
    INSERT INTO users (role, full_name, email, phone, password_hash, status)
    VALUES (account.role, account.full_name, account.login || '@scrum84.example.test', account.phone,
            COALESCE(passwords ->> account.login, passwords ->> '*'), 'ACTIVE')
    ON CONFLICT (lower(email)) DO NOTHING;

    IF NOT EXISTS (SELECT 1 FROM users u
       WHERE lower(u.email) = account.login || '@scrum84.example.test'
         AND u.role = account.role AND u.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'Existing demo account has a conflicting role or status: %', account.login;
    END IF;
    IF account.role = 'CUSTOMER' THEN
      customer_ids := customer_ids || (SELECT id FROM users
        WHERE lower(email) = account.login || '@scrum84.example.test');
    END IF;
  END LOOP;

  SELECT id INTO STRICT admin_id FROM users WHERE lower(email) = 'admin@scrum84.example.test';
  SELECT id INTO STRICT demo_distributor_id FROM users WHERE lower(email) = 'distributor@scrum84.example.test';

  -- One Active distributor (owns the films) and two for UC15: one waiting, one rejected.
  INSERT INTO distributor_profiles (user_id, company_name, representative_name, tax_code,
                                    approval_status, rejection_reason, reviewed_by, reviewed_at)
  SELECT u.id, p.company, p.representative, p.tax_code, p.status, p.reason,
         CASE WHEN p.status = 'PENDING_APPROVAL' THEN NULL ELSE admin_id END,
         CASE WHEN p.status = 'PENDING_APPROVAL' THEN NULL ELSE transaction_timestamp() END
  FROM (VALUES
    ('distributor', 'CineHub Demo Distribution', 'Demo Distributor', '0000000084', 'ACTIVE', NULL),
    ('distributor-pending', 'Sao Mai Films', 'Demo Distributor Pending', '0000000085',
     'PENDING_APPROVAL', NULL),
    ('distributor-rejected', 'Hoa Sen Pictures', 'Demo Distributor Rejected', '0000000086',
     'REJECTED', 'Mã số thuế không khớp với giấy phép kinh doanh đã gửi.')
  ) AS p(login, company, representative, tax_code, status, reason)
  JOIN users u ON lower(u.email) = p.login || '@scrum84.example.test'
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
  -- Prices start a month back, so the tickets of past showtimes also have a price.
  INSERT INTO seat_type_prices (seat_type_id, price, effective_from, created_by)
  SELECT t.id, p.price, local_day - 30, admin_id
  FROM (VALUES ('STANDARD', 90000), ('VIP', 120000), ('COUPLE', 200000)) AS p(code, price)
  JOIN seat_types t ON t.code = p.code
  WHERE NOT EXISTS (SELECT 1 FROM seat_type_prices existing
                    WHERE existing.seat_type_id = t.id
                      AND existing.effective_from <= (local_day - 30)::timestamptz)
  ON CONFLICT (seat_type_id, effective_from) DO NOTHING;

  -- Films (movies-source.json), matched by title so a reset database gets the same data.
  FOR i IN 0 .. jsonb_array_length(films) - 1 LOOP
    film := films -> i;
    film_title := film ->> 'title';
    film_status := film ->> 'status';
    film_group := film ->> 'demo_group';
    -- Now Showing films are released before the oldest demo showtime (a week back); Coming Soon
    -- films stay beyond the demo week.
    film_release := CASE
      WHEN film_group = 'NOW_SHOWING' THEN LEAST((film ->> 'source_release_date')::date, local_day - 8)
      WHEN film_group = 'COMING_SOON' THEN GREATEST((film ->> 'source_release_date')::date, local_day + 8)
      ELSE (film ->> 'source_release_date')::date END;

    -- A source work without confirmed mandatory metadata is replaced by a verified
    -- DRAFT work only through an exact, unmodified legacy identity with no screenings.
    IF film ? 'legacy_title' THEN
      SELECT id INTO movie_key FROM movies WHERE distributor_id=demo_distributor_id
        AND title=film->>'legacy_title';
      IF FOUND THEN
        IF EXISTS(SELECT 1 FROM movies WHERE id=movie_key AND
          (status<>'DRAFT' OR synopsis IS DISTINCT FROM film->>'legacy_synopsis'))
          OR EXISTS(SELECT 1 FROM showtimes WHERE movie_id=movie_key) THEN
          RAISE EXCEPTION 'Legacy draft has user changes or screenings; refusing to replace %',film->>'legacy_title';
        END IF;
        UPDATE movies SET title=film_title,synopsis=film->>'synopsis',
          duration_min=(film->>'duration_minutes')::int,release_date=film_release,
          age_rating=film->>'age_rating',trailer_url=film->>'trailer_url',
          poster_path=posters->>film_title,updated_at=transaction_timestamp() WHERE id=movie_key;
        DELETE FROM movie_genres WHERE movie_id=movie_key;
      END IF;
    END IF;
    movie_key := NULL;
    SELECT id INTO movie_key FROM movies
    WHERE distributor_id = demo_distributor_id AND title = film_title;
    IF movie_key IS NULL THEN
      INSERT INTO movies (distributor_id, title, synopsis, duration_min, release_date, age_rating,
                          trailer_url, status, rejection_reason, reviewed_by, reviewed_at)
      VALUES (demo_distributor_id, film_title, film ->> 'synopsis',
              (film ->> 'duration_minutes')::int, film_release,
              COALESCE(film ->> 'age_rating', 'P'), film ->> 'trailer_url', film_status,
              film ->> 'rejection_reason',
              CASE WHEN film_status IN ('APPROVED', 'REJECTED') THEN admin_id END,
              CASE WHEN film_status IN ('APPROVED', 'REJECTED') THEN transaction_timestamp() END)
      RETURNING id INTO movie_key;
      IF film_status = 'PENDING' THEN
        -- What UC11 does on submission: tell every Administrator.
        INSERT INTO notifications (user_id, type, message, entity_type, entity_id)
        SELECT id, 'FILM_SUBMITTED',
               'Nhà phát hành vừa gửi hồ sơ phim "' || film_title || '" chờ phê duyệt.',
               'MOVIE', movie_key
        FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE';
      END IF;
    ELSIF film_group = 'NOW_SHOWING'
          AND NOT EXISTS (SELECT 1 FROM movies WHERE id = movie_key AND status = 'APPROVED') THEN
      RAISE EXCEPTION 'Existing demo movie is not approved: %', film_title;
    ELSIF film_group = 'COMING_SOON' THEN
      -- Keep the unbooked Coming Soon fixtures in the future across demo weeks.
      UPDATE movies SET release_date = film_release, updated_at = transaction_timestamp()
      WHERE id = movie_key AND release_date <= local_day
        AND NOT EXISTS (SELECT 1 FROM showtimes WHERE movie_id = movie_key);
    END IF;

    -- The demo poster, unless the distributor has uploaded one through the application.
    UPDATE movies SET poster_path = posters ->> film_title, updated_at = transaction_timestamp()
    WHERE id = movie_key AND posters ? film_title
      AND poster_path IS DISTINCT FROM posters ->> film_title
      AND (poster_path IS NULL OR poster_path NOT LIKE '/api/v1/posters/%');

    INSERT INTO genres (name)
    SELECT jsonb_array_elements_text(film -> 'genres') ON CONFLICT (name) DO NOTHING;
    INSERT INTO movie_genres (movie_id, genre_id)
    SELECT movie_key, g.id FROM genres g
    WHERE g.name IN (SELECT jsonb_array_elements_text(film -> 'genres'))
    ON CONFLICT DO NOTHING;
    IF film_group = 'NOW_SHOWING' THEN
      showing_ids := array_append(showing_ids, movie_key);
    END IF;
  END LOOP;
  IF cardinality(showing_ids) = 0 THEN
    RAISE EXCEPTION 'movies-source.json has no NOW_SHOWING film';
  END IF;

  -- Preferred genres of two customers (UC03, input of UC23).
  INSERT INTO user_genre_preferences (user_id, genre_id)
  SELECT u.id, g.id
  FROM (VALUES ('customer-a', 'Hành Động'), ('customer-a', 'Khoa Học Viễn Tưởng'),
               ('customer-b', 'Hoạt hình')) AS p(login, genre)
  JOIN users u ON lower(u.email) = p.login || '@scrum84.example.test'
  JOIN genres g ON g.name = p.genre
  ON CONFLICT DO NOTHING;

  -- Seeded purchases need a session (holds.session_id); this one is already ended.
  INSERT INTO sessions (jti, user_id, issued_at, expires_at, revoked_at)
  SELECT 'demo-seed-' || id, id, timestamptz '2026-01-01 00:00:00+00',
         timestamptz '2026-01-01 00:00:01+00', timestamptz '2026-01-01 00:00:00+00'
  FROM users WHERE id = ANY(customer_ids)
  ON CONFLICT (jti) DO NOTHING;

  FOR room IN SELECT * FROM (VALUES (0, 'Demo R1', '2D', time '14:00'),
                                   (1, 'Demo R2', 'IMAX', time '18:30'))
     AS r(position, name, screen_type, starts_at)
  LOOP
    INSERT INTO rooms (name, screen_type, grid_rows, grid_cols, status)
    VALUES (room.name, room.screen_type, 3, 6, 'ACTIVE') ON CONFLICT (name) DO NOTHING;
    -- A demo room edited through UC17 (other grid, screen type or status) is not reused: the
    -- seats and showtimes below assume the 3 x 6 layout.
    SELECT id INTO room_key FROM rooms
    WHERE name = room.name AND status = 'ACTIVE' AND grid_rows = 3 AND grid_cols = 6
      AND screen_type = room.screen_type;
    IF room_key IS NULL THEN
      RAISE EXCEPTION 'Existing demo room "%" was changed (the seed needs it ACTIVE, %, 3 x 6). Rename that room or reset the database, then run the seed again.',
        room.name, room.screen_type;
    END IF;

    INSERT INTO room_seat_layouts (room_id, version, grid_rows, grid_cols, is_current, created_by)
    VALUES (room_key, 1, 3, 6, TRUE, admin_id)
    ON CONFLICT (room_id, version) DO NOTHING;
    SELECT id INTO layout_key FROM room_seat_layouts
    WHERE room_id = room_key AND is_current AND grid_rows = 3 AND grid_cols = 6;
    IF layout_key IS NULL THEN
      RAISE EXCEPTION 'The seat layout of demo room "%" was changed (the seed needs 3 x 6). Rename that room or reset the database, then run the seed again.',
        room.name;
    END IF;

    INSERT INTO seats (room_id, layout_id, row_label, seat_number, seat_type_id, grid_row, grid_col, col_span)
    SELECT room_key, layout_key, layout.label, col, t.id, layout.grid_row,
           (col - 1) * layout.span + 1, layout.span
    FROM (VALUES ('A', 1, 'STANDARD', 6, 1), ('B', 2, 'VIP', 6, 1), ('C', 3, 'COUPLE', 3, 2))
           AS layout(label, grid_row, code, units, span)
    JOIN seat_types t ON t.code = layout.code
    CROSS JOIN LATERAL generate_series(1, layout.units) AS cols(col)
    ON CONFLICT (room_id, row_label, seat_number) WHERE is_active DO NOTHING;

    -- One showtime per room and day, from a week back to the requested demo horizon. The absolute day decides
    -- the film, so two runs agree on the days they share; an existing showtime is never touched.
    FOR demo_day IN SELECT local_day + n FROM generate_series(-7, future_days) AS days(n)
    LOOP
      show_seq := (demo_day - date '2000-01-01') * 2 + room.position;
      movie_key := showing_ids[1 + (show_seq % cardinality(showing_ids))];
      SELECT duration_min INTO STRICT duration_minutes FROM movies WHERE id = movie_key;
      slot := (demo_day + room.starts_at) AT TIME ZONE 'Asia/Ho_Chi_Minh';
      CONTINUE WHEN EXISTS (
        SELECT 1 FROM showtimes
        WHERE room_id = room_key AND status = 'SCHEDULED'
          AND tstzrange(start_time, end_time, '[)')
              && tstzrange(slot, slot + make_interval(mins => duration_minutes + clean_min), '[)'));

      INSERT INTO showtimes (movie_id, room_id, layout_id, start_time, cleaning_minutes, end_time, status, created_by, created_at)
      VALUES (movie_key, room_key, layout_key, slot, clean_min,
              slot + make_interval(mins => duration_minutes + clean_min), 'SCHEDULED', admin_id,
              LEAST(transaction_timestamp(), slot - interval '10 days'))
      RETURNING id INTO show_key;
      INSERT INTO showtime_seat_inventory (showtime_id, seat_id, state)
      SELECT show_key, id, 'AVAILABLE' FROM seats
      WHERE room_id = room_key AND layout_id = layout_key AND NOT is_blocked
      ON CONFLICT (showtime_id, seat_id) DO NOTHING;

      -- Tickets already bought, the way UC07/UC08 store them (hold -> booking -> tickets ->
      -- payment): 3 bookings for a past showtime, 1 or 2 for a coming one.
      n_bookings := CASE WHEN slot < transaction_timestamp() THEN 3 ELSE 1 + show_seq % 2 END;
      FOR j IN 1 .. n_bookings LOOP
        user_key := customer_ids[1 + ((show_seq + j) % cardinality(customer_ids))];
        bought_at := LEAST(slot - interval '1 day' - make_interval(hours => j),
                           transaction_timestamp() - make_interval(mins => 10 * j));
        INSERT INTO holds (showtime_id, user_id, session_id, status, expires_at, created_at, closed_at)
        VALUES (show_key, user_key, 'demo-seed-' || user_key, 'CONVERTED',
                bought_at + interval '10 minutes', bought_at, bought_at + interval '2 minutes')
        RETURNING id INTO hold_key;

        INSERT INTO hold_items (hold_id, seat_id, seat_type_id, unit_price)
        SELECT hold_key, s.id, s.seat_type_id, price.amount
        FROM showtime_seat_inventory inv
        JOIN seats s ON s.id = inv.seat_id
        JOIN LATERAL (SELECT p.price AS amount FROM seat_type_prices p
                      WHERE p.seat_type_id = s.seat_type_id AND p.effective_from <= bought_at
                      ORDER BY p.effective_from DESC LIMIT 1) price ON TRUE
        WHERE inv.showtime_id = show_key AND inv.state = 'AVAILABLE'
        ORDER BY (s.grid_row + show_seq + j) % 3, s.grid_col
        LIMIT 1 + (show_seq + j) % 3;

        INSERT INTO bookings (booking_code, hold_id, user_id, showtime_id, total_amount, created_at)
        SELECT 'CH' || upper(substr(md5('cinehub-demo-' || hold_key), 1, 8)), hold_key, user_key,
               show_key, COALESCE(sum(unit_price), 0), bought_at + interval '2 minutes'
        FROM hold_items WHERE hold_id = hold_key
        RETURNING id, total_amount INTO booking_key, paid;
        INSERT INTO tickets (booking_id, showtime_id, seat_id, seat_type_id, unit_price, qr_code)
        SELECT booking_key, show_key, seat_id, seat_type_id, unit_price,
               'CH1-' || replace(gen_random_uuid()::text, '-', '')
        FROM hold_items WHERE hold_id = hold_key ORDER BY seat_id;
        UPDATE showtime_seat_inventory SET state = 'SOLD', booking_id = booking_key
        WHERE showtime_id = show_key
          AND seat_id IN (SELECT seat_id FROM hold_items WHERE hold_id = hold_key);
        INSERT INTO payments (user_id, showtime_id, hold_id, booking_id, amount, method, status, created_at)
        VALUES (user_key, show_key, hold_key, booking_key, paid, 'SIMULATED', 'SUCCESS',
                bought_at + interval '2 minutes')
        RETURNING id INTO payment_key;

        -- About one showtime in seven: its last booking was cancelled in time and refunded (UC10).
        IF show_seq % 7 = 3 AND j = n_bookings
           AND bought_at + interval '5 minutes' <= slot - interval '2 hours' THEN
          UPDATE bookings SET status = 'CANCELLED', cancelled_at = bought_at + interval '5 minutes'
          WHERE id = booking_key;
          UPDATE tickets SET status = 'CANCELLED' WHERE booking_id = booking_key;
          UPDATE showtime_seat_inventory SET state = 'AVAILABLE', booking_id = NULL
          WHERE booking_id = booking_key;
          INSERT INTO refunds (payment_id, booking_id, amount, status, created_at)
          VALUES (payment_key, booking_key, paid, 'COMPLETED', bought_at + interval '5 minutes');
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END;
$seed$;
