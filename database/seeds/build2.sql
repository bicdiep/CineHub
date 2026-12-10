-- SCRUM-152 / CH-134. Appended to demo.sql by demo.mjs --build-2 in the SAME transaction.
-- No schema changes, no reset of records that a tester has changed. Audit seedKey identifies
-- fixtures independently of their mutable dates, notes, room or status.
DO $build2$
DECLARE
  local_day date := (transaction_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  admin_key bigint;
  distributor_key bigint;
  customer_key bigint;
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

  -- A third, initially inactive room with all seat types and a blocked couple seat (UC17).
  INSERT INTO rooms(name,screen_type,grid_rows,grid_cols,status)
    VALUES('Demo R3','3D',3,6,'INACTIVE') ON CONFLICT(name) DO NOTHING;
  SELECT id INTO STRICT room_three FROM rooms
    WHERE name='Demo R3' AND screen_type='3D' AND grid_rows=3 AND grid_cols=6;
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
END;
$build2$;
