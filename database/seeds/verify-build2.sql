-- Read-only reviewer checks for SCRUM-152. Counts are for the seeded demo accounts/rooms.
SELECT approval_status,count(*) FROM distributor_profiles dp JOIN users u ON u.id=dp.user_id
  WHERE u.email LIKE '%@scrum84.example.test' GROUP BY approval_status ORDER BY approval_status;
SELECT m.status,count(*) FROM movies m JOIN users u ON u.id=m.distributor_id
  WHERE u.email='distributor@scrum84.example.test' GROUP BY m.status ORDER BY m.status;
SELECT sr.id,sr.status,sr.date_from,sr.date_to,sr.showings_per_day,
  (SELECT count(*) FROM showtimes sh WHERE sh.request_id=sr.id AND sh.status='SCHEDULED') scheduled
  FROM showtime_requests sr JOIN audit_log a ON a.entity_type='SHOWTIME_REQUEST' AND a.entity_id=sr.id
  WHERE a.new_value->>'seedKey' LIKE 'SCRUM-152/request/%' ORDER BY sr.id;
SELECT r.name,r.status,l.version,count(s.id) seats,count(s.id) FILTER(WHERE s.is_blocked) blocked
  FROM rooms r JOIN room_seat_layouts l ON l.room_id=r.id AND l.is_current
  LEFT JOIN seats s ON s.layout_id=l.id AND s.is_active
  WHERE r.name IN('Demo R1','Demo R2','Demo R3') GROUP BY r.name,r.status,l.version ORDER BY r.name;
SELECT r.name,count(DISTINCT (sh.start_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) future_days
  FROM rooms r JOIN showtimes sh ON sh.room_id=r.id AND sh.status='SCHEDULED'
  WHERE r.name IN('Demo R1','Demo R2') AND (sh.start_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
    BETWEEN (clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date+1
    AND (clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date+14 GROUP BY r.name ORDER BY r.name;
SELECT CASE WHEN b.status='CANCELLED' THEN 'CANCELLED'
    WHEN sh.end_time<=clock_timestamp() THEN 'PAST (Used)' ELSE 'VALID' END AS display_status,
  count(*) bookings,sum(b.total_amount) amount
  FROM bookings b JOIN showtimes sh ON sh.id=b.showtime_id JOIN users u ON u.id=b.user_id
  WHERE u.email LIKE '%@scrum84.example.test' GROUP BY 1 ORDER BY 1;
SELECT count(*) FILTER(WHERE t.status='VALID') valid_tickets,
  COALESCE(sum(t.unit_price) FILTER(WHERE t.status='VALID'),0) valid_ticket_revenue,
  count(*) FILTER(WHERE t.status='CANCELLED') cancelled_tickets
  FROM tickets t JOIN bookings b ON b.id=t.booking_id JOIN users u ON u.id=b.user_id
  WHERE u.email LIKE '%@scrum84.example.test';
SELECT sh.id,r.name,sh.start_time,sh.status,a.new_value->>'seedKey' AS fixture,
  (SELECT count(*) FROM showtime_seat_inventory i WHERE i.showtime_id=sh.id AND i.state='HELD'
    AND i.expires_at>clock_timestamp()) held,
  (SELECT count(*) FROM showtime_seat_inventory i WHERE i.showtime_id=sh.id AND i.state='SOLD') sold
  FROM showtimes sh JOIN rooms r ON r.id=sh.room_id JOIN audit_log a ON a.entity_type='SHOWTIME' AND a.entity_id=sh.id
  WHERE a.new_value->>'seedKey' LIKE 'SCRUM-152/showtime/%' ORDER BY sh.start_time,sh.id;
-- Must return no rows: scheduled intervals overlap, or a SCHEDULED request misses a day.
SELECT a.id,b.id FROM showtimes a JOIN showtimes b ON a.id<b.id AND a.room_id=b.room_id
  WHERE a.status='SCHEDULED' AND b.status='SCHEDULED'
    AND tstzrange(a.start_time,a.end_time,'[)') && tstzrange(b.start_time,b.end_time,'[)');
SELECT sr.id,d::date AS missing_day FROM showtime_requests sr
  CROSS JOIN LATERAL generate_series(sr.date_from::timestamp,sr.date_to::timestamp,interval '1 day') d
  WHERE sr.status='SCHEDULED' AND (SELECT count(*) FROM showtimes sh WHERE sh.request_id=sr.id
    AND sh.status='SCHEDULED' AND (sh.start_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date=d::date)<sr.showings_per_day;

-- Ownership / pagination fixtures and real sales by Distributor (including empty owner).
SELECT u.email,dp.approval_status,
  (SELECT count(*) FROM movies m WHERE m.distributor_id=u.id) films,
  (SELECT count(*) FROM showtime_requests sr JOIN movies m ON m.id=sr.movie_id WHERE m.distributor_id=u.id) requests,
  (SELECT count(*) FROM tickets t JOIN showtimes sh ON sh.id=t.showtime_id JOIN movies m ON m.id=sh.movie_id
    WHERE m.distributor_id=u.id AND t.status='VALID') valid_tickets
  FROM users u JOIN distributor_profiles dp ON dp.user_id=u.id
  WHERE u.email IN('distributor@scrum84.example.test','distributor-b@scrum84.example.test',
    'distributor-empty@scrum84.example.test') ORDER BY u.email;
-- Resolve mutable fixture IDs from stable seed keys; never assume numeric IDs from the master.
SELECT entity_type,entity_id,new_value->>'seedKey' seed_key FROM audit_log
  WHERE new_value->>'seedKey' LIKE 'SCRUM-152/movie/%'
     OR new_value->>'seedKey'='SCRUM-152/request/dist-b' ORDER BY entity_type,entity_id;
