import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
import { SkeletonRegion, SkeletonRows } from '../../shared/components/Skeleton/Skeleton.js';
import { formatShowtime, formatVnd, roomLabel } from '../../shared/utils/format.js';
import { getMyBookings } from './bookingApi.js';
import type { BookingListItem } from './bookingApi.js';
import { errorMessage, isUnauthenticated } from './errorMessages.js';
import { StatusBadge } from './StatusBadge.js';

type Load =
  | { state: 'loading' }
  | { state: 'ready'; bookings: BookingListItem[] }
  | { state: 'error'; message: string };

/** UC09 steps 1-4: the customer's bookings, newest first; each one opens its details. */
export function BookingHistoryPage() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    getMyBookings()
      .then((bookings) => active && setLoad({ state: 'ready', bookings }))
      .catch((error: unknown) => {
        if (!active) return;
        // The session ended: sign in again and come back to the history.
        if (isUnauthenticated(error))
          navigate(`/login?next=${encodeURIComponent('/history')}`, true);
        else setLoad({ state: 'error', message: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  if (load.state === 'loading')
    return (
      <section className="auth-card wide" aria-labelledby="history-title">
        <h1 id="history-title">Lịch sử đặt vé</h1>
        <SkeletonRegion label="Đang tải lịch sử đặt vé…">
          <SkeletonRows rows={3} height="6rem" />
        </SkeletonRegion>
      </section>
    );

  return (
    <section className="auth-card wide" aria-labelledby="history-title">
      <h1 id="history-title">Lịch sử đặt vé</h1>
      {load.state === 'error' && (
        <>
          {/* UC09 A2: the data cannot be loaded. */}
          <div className="notice notice-error" role="alert">
            <strong>
              <span aria-hidden="true">(!) </span>Không thể tải lịch sử đặt vé
            </strong>
            <p>{load.message}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setLoad({ state: 'loading' });
              setAttempt((n) => n + 1);
            }}
          >
            Thử lại
          </Button>
        </>
      )}
      {load.state === 'ready' && load.bookings.length === 0 && (
        // UC09 A1: no booking yet.
        <div className="empty-state" role="status">
          <span className="empty-icon" aria-hidden="true">
            🎟️
          </span>
          <p>Bạn chưa có vé nào.</p>
          <Link to="/" className="btn btn-primary">
            Xem phim đang chiếu
          </Link>
        </div>
      )}
      {load.state === 'ready' && load.bookings.length > 0 && (
        <ul className="booking-list">
          {load.bookings.map((b) => (
            <li key={b.bookingId} className="booking-item">
              <div className="booking-main">
                <div className="booking-head">
                  <strong>{b.movieTitle}</strong>
                  <StatusBadge status={b.displayStatus} />
                </div>
                <p className="checkout-meta">
                  {formatShowtime(b.startTime)} · {roomLabel(b.roomName)} ({b.screenType})
                </p>
                <p className="checkout-meta">Ghế {b.seats.join(', ')}</p>
                <p className="checkout-meta">
                  Mã {b.bookingCode} · {b.ticketCount} vé · {formatVnd(b.totalAmount)}
                </p>
              </div>
              <Link
                to={`/history/${b.bookingId}`}
                className="btn btn-outline"
                ariaLabel={`Xem chi tiết đơn ${b.bookingCode}, ${b.movieTitle}`}
              >
                Xem chi tiết
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
