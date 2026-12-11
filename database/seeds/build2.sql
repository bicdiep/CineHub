-- SCRUM-152 / CH-134. Appended to demo.sql by demo.mjs --build-2 in the SAME transaction.
-- No schema changes, no reset of records that a tester has changed. Audit seedKey identifies
-- fixtures independently of their mutable dates, notes, room or status.
DO $build2$
DECLARE
  films jsonb := COALESCE(NULLIF(current_setting('cinehub_demo.build2_films', true), ''), '[]')::jsonb;
  posters jsonb := COALESCE(NULLIF(current_setting('cinehub_demo.posters', true), ''), '{}')::jsonb;
  film jsonb;
  old_title text;
  old_movie record;
  local_day date := (transaction_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  admin_key bigint;
  distributor_key bigint;
  customer_key bigint;
  distributor_b bigint;
  movie_b bigint;
  booking_key bigint;
  paid bigint;
  movie_key bigint;
  room_one bigint;
  room_two bigint;
  room_three bigint;
  layout_key bigint;
  request_key bigint;
  scheduled_request bigint;
  show_key bigint;
  seat_key bigint;
  hold_key bigint;
  duration_minutes integer;
  clean_min integer;
  spec record;
  slot timestamptz;
  fixture_key text;
BEGIN
  IF current_setting('cinehub_demo.build2', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Run build2.sql through demo.mjs --build-2';
  END IF;
  PERFORM pg_advisory_xact_lock(84, 67);
  SELECT id INTO STRICT admin_key FROM users WHERE lower(email)='admin@scrum84.example.test';
  SELECT id INTO STRICT distributor_key FROM users WHERE lower(email)='distributor@scrum84.example.test';
  SELECT id INTO STRICT customer_key FROM users WHERE lower(email)='customer-a@scrum84.example.test';
  SELECT id,duration_min INTO STRICT movie_key,duration_minutes FROM movies
    WHERE distributor_id=distributor_key AND status='APPROVED' AND duration_min <= 165
    ORDER BY id LIMIT 1;
  SELECT id INTO STRICT room_one FROM rooms WHERE name='Demo R1';
  SELECT id INTO STRICT room_two FROM rooms WHERE name='Demo R2';
  SELECT value::int INTO STRICT clean_min FROM system_settings WHERE key='cleaning_minutes';

  -- Dist-A is the original distributor. Dist-B exercises ownership and sales filters;
  -- Dist-Empty deliberately owns no film/request. Compatibility logins are separate accounts.
  FOR spec IN SELECT * FROM (VALUES
    ('distributor-b@scrum84.example.test','DISTRIBUTOR','Dist-B','ACTIVE','0000000152'),
    ('distributor-empty@scrum84.example.test','DISTRIBUTOR','Dist-Empty','ACTIVE','0000000153'),
    ('customer@cinehub.vn','CUSTOMER','Master Customer',NULL,NULL),
    ('admin@cinehub.vn','ADMIN','Master Administrator',NULL,NULL),
    ('distributor@cinehub.vn','DISTRIBUTOR','Master Active Distributor','ACTIVE','0000000154'),
    ('pending_dist@cinehub.vn','DISTRIBUTOR','Master Pending Distributor','PENDING_APPROVAL','0000000155'),
    ('rejected_dist@cinehub.vn','DISTRIBUTOR','Master Rejected Distributor','REJECTED','0000000156')
  ) v(email,role,name,status,tax_code) LOOP
    INSERT INTO users(email,role,full_name,password_hash)
      VALUES(spec.email,spec.role,spec.name,COALESCE(
        current_setting('cinehub_demo.passwords')::jsonb->>spec.email,
        current_setting('cinehub_demo.passwords')::jsonb->>'*'))
      ON CONFLICT(lower(email)) DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM users WHERE lower(email)=spec.email AND role=spec.role) THEN
      RAISE EXCEPTION 'Build-2 account has a conflicting role: %',spec.email;
    END IF;
    IF spec.role='DISTRIBUTOR' THEN
      INSERT INTO distributor_profiles(user_id,company_name,representative_name,tax_code,
        approval_status,rejection_reason,reviewed_by,reviewed_at)
      SELECT id,spec.name,spec.name,spec.tax_code,spec.status,
        CASE WHEN spec.status='REJECTED' THEN 'Giấy phép kinh doanh không hợp lệ' END,
        CASE WHEN spec.status<>'PENDING_APPROVAL' THEN admin_key END,
        CASE WHEN spec.status<>'PENDING_APPROVAL' THEN transaction_timestamp() END
      FROM users WHERE lower(email)=spec.email ON CONFLICT(user_id) DO NOTHING;
    END IF;
  END LOOP;
  SELECT id INTO STRICT distributor_b FROM users WHERE email='distributor-b@scrum84.example.test';

  -- Real, independently sourced films; workflow status/ownership are demo scenarios only.
  IF jsonb_array_length(films) <> 13 THEN
    RAISE EXCEPTION 'Build-2 requires all 13 sourced film records';
  END IF;
  FOR spec IN SELECT n,CASE WHEN n=13 THEN distributor_b ELSE distributor_key END AS owner,
    CASE WHEN n=13 THEN 'APPROVED' ELSE (ARRAY['DRAFT','PENDING','APPROVED','REJECTED'])[1+(n-1)%4] END AS status
    FROM generate_series(1,13) n LOOP
    film := films -> (spec.n-1);
    fixture_key := 'SCRUM-152/movie/owner/'||spec.n;
    show_key := NULL;
    SELECT m.* INTO old_movie FROM movies m JOIN audit_log a ON a.entity_id=m.id
      WHERE a.entity_type='MOVIE' AND a.new_value->>'seedKey'=fixture_key;
    IF FOUND THEN
      old_title := CASE WHEN spec.n=13 THEN 'Build-2 Dist-B Approved' ELSE 'Build-2 Dist-A Film '||spec.n END;
      -- Upgrade only untouched legacy placeholders. Never overwrite a tester's edited film.
      CONTINUE WHEN old_movie.title <> old_title OR old_movie.synopsis <>
        'Dữ liệu kiểm thử phân trang và cô lập nhà phát hành.' OR old_movie.duration_min <> 90;
      IF EXISTS(SELECT 1 FROM showtimes WHERE movie_id=old_movie.id
        AND status='SCHEDULED' AND end_time-start_time < make_interval(mins=>(film->>'duration_minutes')::int+cleaning_minutes)) THEN
        RAISE EXCEPTION 'Legacy film % has a screening too short for its correct runtime; review before upgrading',old_title;
      END IF;
      show_key := old_movie.id;
      UPDATE movies SET title=film->>'title',synopsis=film->>'synopsis',
        duration_min=(film->>'duration_minutes')::int,age_rating=film->>'age_rating',
        poster_path=posters->>(film->>'title'),trailer_url=film->>'trailer_url',updated_at=transaction_timestamp()
        WHERE id=show_key;
      UPDATE showtimes SET end_time=start_time+make_interval(mins=>(film->>'duration_minutes')::int+cleaning_minutes),
        updated_at=transaction_timestamp() WHERE movie_id=show_key;
      DELETE FROM movie_genres WHERE movie_id=show_key;
    ELSE
      INSERT INTO movies(distributor_id,title,synopsis,duration_min,release_date,poster_path,trailer_url,
        age_rating,status,rejection_reason,reviewed_by,reviewed_at)
      VALUES(spec.owner,film->>'title',film->>'synopsis',(film->>'duration_minutes')::int,local_day-8,
        posters->>(film->>'title'),film->>'trailer_url',film->>'age_rating',spec.status,
        CASE WHEN spec.status='REJECTED' THEN 'Cần bổ sung hồ sơ quyền phát hành trước khi duyệt.' END,
        CASE WHEN spec.status IN('APPROVED','REJECTED') THEN admin_key END,
        CASE WHEN spec.status IN('APPROVED','REJECTED') THEN transaction_timestamp() END)
      RETURNING id INTO show_key;
      INSERT INTO audit_log(actor_id,entity_type,entity_id,action,new_value)
        VALUES(admin_key,'MOVIE',show_key,'CREATE',jsonb_build_object('seedKey',fixture_key));
    END IF;
    INSERT INTO genres(name) SELECT jsonb_array_elements_text(film->'genres') ON CONFLICT(name) DO NOTHING;
    INSERT INTO movie_genres(movie_id,genre_id)
      SELECT show_key,id FROM genres WHERE name IN(SELECT jsonb_array_elements_text(film->'genres')) ON CONFLICT DO NOTHING;
    INSERT INTO audit_log(actor_id,entity_type,entity_id,action,new_value)
      VALUES(admin_key,'MOVIE',show_key,'UPDATE',jsonb_build_object('seedKey',fixture_key||'/metadata-v2',
        'sourceUrl',film->>'source_url','metadataVersion',2));
  END LOOP;
  SELECT entity_id INTO STRICT movie_b FROM audit_log
    WHERE entity_type='MOVIE' AND new_value->>'seedKey'='SCRUM-152/movie/owner/13';
  fixture_key := 'SCRUM-152/request/dist-b';
  IF NOT EXISTS(SELECT 1 FROM audit_log WHERE entity_type='SHOWTIME_REQUEST' AND new_value->>'seedKey'=fixture_key) THEN
    INSERT INTO showtime_requests(movie_id,date_from,date_to,preferred_times,showings_per_day,notes,status)
      VALUES(movie_b,local_day+10,local_day+11,'["10:00"]',1,'Build-2 Dist-B ownership fixture','PENDING')
      RETURNING id INTO request_key;
    INSERT INTO audit_log(actor_id,entity_type,entity_id,action,new_value)
      VALUES(distributor_b,'SHOWTIME_REQUEST',request_key,'CREATE',jsonb_build_object('seedKey',fixture_key));
  END IF;

  -- A third, initially inactive room with all seat types and a blocked couple seat (UC17).
  INSERT INTO rooms(name,screen_type,grid_rows,grid_cols,status)
    VALUES('Demo R3','3D',3,6,'INACTIVE') ON CONFLICT(name) DO NOTHING RETURNING id INTO room_three;
  IF room_three IS NOT NULL THEN
    INSERT INTO room_seat_layouts(room_id,version,grid_rows,grid_cols,is_current,created_by)
      VALUES(room_three,1,3,6,true,admin_key) ON CONFLICT(room_id,version) DO NOTHING;
    SELECT id INTO STRICT layout_key FROM room_seat_layouts
      WHERE room_id=room_three AND is_current AND grid_rows=3 AND grid_cols=6;
    INSERT INTO seats(room_id,layout_id,row_label,seat_number,seat_type_id,grid_row,grid_col,col_span,is_blocked)
      SELECT room_three,layout_key,l.label,n,t.id,l.grid_row,(n-1)*l.span+1,l.span,
        l.label='C' AND n=3
      FROM (VALUES('A',1,'STANDARD',6,1),('B',2,'VIP',6,1),('C',3,'COUPLE',3,2)) l(label,grid_row,code,units,span)
      JOIN seat_types t ON t.code=l.code CROSS JOIN LATERAL generate_series(1,l.units) n
      ON CONFLICT(room_id,row_label,seat_number) WHERE is_active DO NOTHING;

  END IF;

  -- Every request status; only create missing fixtures, never reset a review/scheduling action.
  FOR spec IN SELECT * FROM (VALUES
    ('pending','PENDING',8,9),('accepted','ACCEPTED',4,5),
    ('rejected','REJECTED',6,7),('scheduled','SCHEDULED',1,2)
  ) r(label,status,day_from,day_to) LOOP
    fixture_key := 'SCRUM-152/request/' || spec.label;
    request_key := NULL;
    SELECT sr.id INTO request_key FROM showtime_requests sr JOIN audit_log a ON a.entity_id=sr.id
      WHERE a.entity_type='SHOWTIME_REQUEST' AND a.new_value->>'seedKey'=fixture_key LIMIT 1;
    IF request_key IS NULL THEN
      INSERT INTO showtime_requests(movie_id,date_from,date_to,preferred_times,showings_per_day,notes,
        status,reject_reason,reviewed_by,reviewed_at)
      VALUES(movie_key,local_day+spec.day_from,local_day+spec.day_to,'["07:00"]',1,
        'Dữ liệu build-2 SCRUM-152: ' || spec.label,spec.status,
        CASE WHEN spec.status='REJECTED' THEN 'Khung giờ chưa phù hợp với kế hoạch khai thác phòng.' END,
        CASE WHEN spec.status<>'PENDING' THEN admin_key END,
        CASE WHEN spec.status<>'PENDING' THEN transaction_timestamp() END)
      RETURNING id INTO request_key;
      INSERT INTO audit_log(actor_id,entity_type,entity_id,action,new_value)
        VALUES(admin_key,'SHOWTIME_REQUEST',request_key,'CREATE',
          jsonb_build_object('seedKey',fixture_key,'status',spec.status));
      INSERT INTO notifications(user_id,type,message,entity_type,entity_id)
        VALUES(CASE WHEN spec.status='PENDING' THEN admin_key ELSE distributor_key END,
          'SHOWTIME_REQUEST_' || CASE WHEN spec.status='PENDING' THEN 'SUBMITTED' ELSE spec.status END,
          'Yêu cầu suất chiếu demo build-2: ' || spec.status,'SHOWTIME_REQUEST',request_key);
    END IF;
    IF spec.label='scheduled' THEN scheduled_request := request_key; END IF;
  END LOOP;

  -- 14 empty future screenings for UC26; two linked screenings fulfil the SCHEDULED request;
  -- a live held screening and retained cancellation history exercise the other UC26 branches.
  FOR spec IN
    SELECT 'empty/'||(local_day+n)::text AS key,room_two AS room_id,local_day+n AS day,
      time '10:00' AS starts_at,NULL::bigint AS request_id,'SCHEDULED'::text AS status,false AS held
      FROM generate_series(1,14) n
    UNION ALL
    SELECT 'scheduled/'||sr.id||'/'||d::date,room_one,d::date,time '07:00',sr.id,'SCHEDULED',false
      FROM showtime_requests sr CROSS JOIN LATERAL generate_series(sr.date_from::timestamp,
        sr.date_to::timestamp,interval '1 day') d WHERE sr.id=scheduled_request AND sr.status='SCHEDULED'
    UNION ALL SELECT 'held/'||(local_day+1)::text,room_two,local_day+1,time '14:00',NULL,'SCHEDULED',true
    UNION ALL SELECT 'cancelled/'||(local_day+1)::text,room_two,local_day+1,time '10:00',NULL,'CANCELLED',false
  LOOP
    fixture_key := 'SCRUM-152/showtime/' || spec.key;
    CONTINUE WHEN EXISTS(SELECT 1 FROM showtimes sh JOIN audit_log a ON a.entity_id=sh.id
      WHERE a.entity_type='SHOWTIME' AND a.new_value->>'seedKey'=fixture_key);
    slot := (spec.day+spec.starts_at) AT TIME ZONE 'Asia/Ho_Chi_Minh';
    IF spec.status='SCHEDULED' AND EXISTS(SELECT 1 FROM showtimes sh
      WHERE sh.room_id=spec.room_id AND sh.status='SCHEDULED'
      AND tstzrange(sh.start_time,sh.end_time,'[)') && tstzrange(slot,
        slot+make_interval(mins=>duration_minutes+clean_min),'[)')) THEN
      RAISE EXCEPTION 'Build-2 fixture % conflicts with existing data. Use a fresh test database or choose a separate demo database.', fixture_key;
    END IF;
    SELECT id INTO STRICT layout_key FROM room_seat_layouts WHERE room_id=spec.room_id AND is_current;
    INSERT INTO showtimes(movie_id,room_id,layout_id,request_id,start_time,cleaning_minutes,end_time,
      status,created_by,cancel_reason,cancelled_by,cancelled_at)
    VALUES(movie_key,spec.room_id,layout_key,spec.request_id,slot,clean_min,
      slot+make_interval(mins=>duration_minutes+clean_min),spec.status,admin_key,
      CASE WHEN spec.status='CANCELLED' THEN 'Demo build-2: bảo trì phòng' END,
      CASE WHEN spec.status='CANCELLED' THEN admin_key END,
      CASE WHEN spec.status='CANCELLED' THEN transaction_timestamp() END)
    RETURNING id INTO show_key;
    INSERT INTO showtime_seat_inventory(showtime_id,seat_id,state)
      SELECT show_key,id,'AVAILABLE' FROM seats WHERE room_id=spec.room_id AND layout_id=layout_key
        AND is_active AND NOT is_blocked;
    IF NOT FOUND THEN RAISE EXCEPTION 'Build-2 fixture room has no bookable seats'; END IF;
    INSERT INTO audit_log(actor_id,entity_type,entity_id,action,new_value)
      VALUES(admin_key,'SHOWTIME',show_key,'CREATE',jsonb_build_object('seedKey',fixture_key,'status',spec.status));
    IF spec.held THEN
      -- An actual short-lived hold, not a permanently blocked inventory row or a usable JWT.
      INSERT INTO sessions(jti,user_id,issued_at,expires_at)
        VALUES('build2-hold-'||show_key,customer_key,transaction_timestamp(),transaction_timestamp()+interval '30 minutes');
      INSERT INTO holds(showtime_id,user_id,session_id,status,created_at,expires_at)
        VALUES(show_key,customer_key,'build2-hold-'||show_key,'ACTIVE',transaction_timestamp(),
          transaction_timestamp()+interval '10 minutes') RETURNING id INTO hold_key;
      SELECT seat_id INTO STRICT seat_key FROM showtime_seat_inventory WHERE showtime_id=show_key ORDER BY seat_id LIMIT 1;
      INSERT INTO hold_items(hold_id,seat_id,seat_type_id,unit_price)
        SELECT hold_key,s.id,s.seat_type_id,p.price FROM seats s JOIN LATERAL
          (SELECT price FROM seat_type_prices WHERE seat_type_id=s.seat_type_id
           AND effective_from<=transaction_timestamp() ORDER BY effective_from DESC LIMIT 1) p ON true
        WHERE s.id=seat_key;
      IF NOT FOUND THEN RAISE EXCEPTION 'No effective price for build-2 held seat'; END IF;
      UPDATE showtime_seat_inventory SET state='HELD',hold_id=hold_key,
        expires_at=transaction_timestamp()+interval '10 minutes' WHERE showtime_id=show_key AND seat_id=seat_key;
    END IF;
  END LOOP;
  -- Two real paid bookings for Dist-B, at 10:00 in R1 (separate from R2 empty fixtures).
  FOR spec IN SELECT n FROM generate_series(1,2) n LOOP
    fixture_key := 'SCRUM-152/showtime/dist-b/'||spec.n;
    CONTINUE WHEN EXISTS(SELECT 1 FROM audit_log WHERE entity_type='SHOWTIME' AND new_value->>'seedKey'=fixture_key);
    slot := (local_day+spec.n+time '10:00') AT TIME ZONE 'Asia/Ho_Chi_Minh';
    SELECT duration_min INTO STRICT duration_minutes FROM movies WHERE id=movie_b;
    IF EXISTS(SELECT 1 FROM showtimes WHERE room_id=room_one AND status='SCHEDULED'
      AND tstzrange(start_time,end_time,'[)') && tstzrange(slot,slot+make_interval(mins=>duration_minutes+clean_min),'[)')) THEN
      RAISE EXCEPTION 'Build-2 fixture % conflicts with existing data',fixture_key;
    END IF;
    SELECT id INTO STRICT layout_key FROM room_seat_layouts WHERE room_id=room_one AND is_current;
    INSERT INTO showtimes(movie_id,room_id,layout_id,start_time,end_time,cleaning_minutes,created_by)
      VALUES(movie_b,room_one,layout_key,slot,slot+make_interval(mins=>duration_minutes+clean_min),clean_min,admin_key)
      RETURNING id INTO show_key;
    INSERT INTO showtime_seat_inventory(showtime_id,seat_id,state)
      SELECT show_key,id,'AVAILABLE' FROM seats WHERE layout_id=layout_key AND is_active AND NOT is_blocked;
    SELECT seat_id INTO STRICT seat_key FROM showtime_seat_inventory WHERE showtime_id=show_key ORDER BY seat_id LIMIT 1;
    INSERT INTO sessions(jti,user_id,issued_at,expires_at,revoked_at)
      VALUES('build2-sale-'||show_key,customer_key,transaction_timestamp()-interval '5 minutes',
        transaction_timestamp()+interval '5 minutes',transaction_timestamp());
    INSERT INTO holds(showtime_id,user_id,session_id,status,expires_at,closed_at)
      VALUES(show_key,customer_key,'build2-sale-'||show_key,'CONVERTED',transaction_timestamp()+interval '5 minutes',transaction_timestamp())
      RETURNING id INTO hold_key;
    INSERT INTO hold_items(hold_id,seat_id,seat_type_id,unit_price)
      SELECT hold_key,s.id,s.seat_type_id,p.price FROM seats s JOIN LATERAL
        (SELECT price FROM seat_type_prices WHERE seat_type_id=s.seat_type_id AND effective_from<=transaction_timestamp()
         ORDER BY effective_from DESC LIMIT 1) p ON true WHERE s.id=seat_key RETURNING unit_price INTO paid;
    IF NOT FOUND THEN RAISE EXCEPTION 'No effective price for build-2 Dist-B purchase'; END IF;
    INSERT INTO bookings(booking_code,hold_id,user_id,showtime_id,total_amount)
      VALUES('CH'||upper(substr(md5('build2-sale-'||show_key),1,8)),hold_key,customer_key,show_key,paid)
      RETURNING id INTO booking_key;
    INSERT INTO tickets(booking_id,showtime_id,seat_id,seat_type_id,unit_price,qr_code)
      SELECT booking_key,show_key,seat_id,seat_type_id,unit_price,'CH1-'||replace(gen_random_uuid()::text,'-','')
      FROM hold_items WHERE hold_id=hold_key;
    UPDATE showtime_seat_inventory SET state='SOLD',booking_id=booking_key WHERE showtime_id=show_key AND seat_id=seat_key;
    INSERT INTO payments(user_id,showtime_id,hold_id,booking_id,amount,method,status)
      VALUES(customer_key,show_key,hold_key,booking_key,paid,'SIMULATED','SUCCESS');
    INSERT INTO audit_log(actor_id,entity_type,entity_id,action,new_value)
      VALUES(admin_key,'SHOWTIME',show_key,'CREATE',jsonb_build_object('seedKey',fixture_key));
  END LOOP;

  -- Bookable catalogue screenings for all four published ownership films. These are
  -- additive demo slots: a tester's occupied, edited or cancelled slot is never reset.
  FOR spec IN SELECT m.id movie_id,m.duration_min,r.room_id,r.starts_at,local_day+d AS show_day,
    r.n FROM (VALUES(3,room_one,time '10:00'),(7,room_one,time '18:00'),
      (11,room_two,time '14:00'),(13,room_two,time '21:30')) r(n,room_id,starts_at)
    JOIN audit_log a ON a.entity_type='MOVIE' AND a.new_value->>'seedKey'='SCRUM-152/movie/owner/'||r.n
    JOIN movies m ON m.id=a.entity_id AND m.status='APPROVED'
    CROSS JOIN generate_series(0,14) d
  LOOP
    slot := (spec.show_day+spec.starts_at) AT TIME ZONE 'Asia/Ho_Chi_Minh';
    CONTINUE WHEN slot<=transaction_timestamp();
    fixture_key := 'SCRUM-152/catalog/'||spec.n||'/'||spec.show_day;
    CONTINUE WHEN EXISTS(SELECT 1 FROM audit_log WHERE entity_type='SHOWTIME' AND new_value->>'seedKey'=fixture_key);
    CONTINUE WHEN EXISTS(SELECT 1 FROM showtimes WHERE room_id=spec.room_id AND status='SCHEDULED'
      AND tstzrange(start_time,end_time,'[)') && tstzrange(slot,slot+make_interval(mins=>spec.duration_min+clean_min),'[)'));
    SELECT id INTO STRICT layout_key FROM room_seat_layouts WHERE room_id=spec.room_id AND is_current;
    INSERT INTO showtimes(movie_id,room_id,layout_id,start_time,end_time,cleaning_minutes,status,created_by)
      VALUES(spec.movie_id,spec.room_id,layout_key,slot,slot+make_interval(mins=>spec.duration_min+clean_min),
        clean_min,'SCHEDULED',admin_key) RETURNING id INTO show_key;
    INSERT INTO showtime_seat_inventory(showtime_id,seat_id,state)
      SELECT show_key,id,'AVAILABLE' FROM seats WHERE layout_id=layout_key AND is_active AND NOT is_blocked;
    IF NOT FOUND THEN RAISE EXCEPTION 'Catalogue screening has no bookable seats'; END IF;
    INSERT INTO audit_log(actor_id,entity_type,entity_id,action,new_value)
      VALUES(admin_key,'SHOWTIME',show_key,'CREATE',jsonb_build_object('seedKey',fixture_key));
  END LOOP;
END;
$build2$;
