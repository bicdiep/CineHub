import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { formatShowtime, formatVnd, roomLabel } from '../../shared/utils/format.js';
import { getMyBookings } from './bookingApi.js';
import type { BookingListItem } from './bookingApi.js';
import { errorMessage, isUnauthenticated } from './errorMessages.js';

type Load =
  | { state: 'loading' }
  | { state: 'ready'; bookings: BookingListItem[] }
  | { state: 'error'; message: string };

/** UC09 / F4.1: booking history; each entry opens its e-ticket (QR codes). */
export function BookingHistoryPage() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  useEffect(() => {
    let active = true;
    getMyBookings()
      .then((bookings) => active && setLoad({ state: 'ready', bookings }))
      .catch((error: unknown) => {
        if (!active) return;
        if (isUnauthenticated(error)) navigate('/login', true);
        else setLoad({ state: 'error', message: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, []);

  if (load.state === 'loading')
    return (
      <p className="center-note" role="status">
        Đang tải lịch sử đặt vé…
      </p>
    );

  return (
    <section className="auth-card wide" aria-labelledby="history-title">
      <h1 id="history-title">Lịch sử đặt vé</h1>
      {load.state === 'error' && (
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>Không thể tải lịch sử đặt vé
          </strong>
          <p>{load.message}</p>
        </div>
      )}
      {load.state === 'ready' && load.bookings.length === 0 && (
        <p className="center-note">
          Bạn chưa có đơn đặt vé nào. <Link to="/">Xem phim đang chiếu</Link>
        </p>
      )}
      {load.state === 'ready' && load.bookings.length > 0 && (
        <ul className="booking-list">
          {load.bookings.map((b) => (
            <li key={b.bookingId} className="booking-item">
              <div>
                <strong>{b.movieTitle}</strong>
                <p className="checkout-meta">
                  {formatShowtime(b.startTime)} · {roomLabel(b.roomName)} ({b.screenType})
                </p>
                <p className="checkout-meta">
                  Mã {b.bookingCode} · {b.ticketCount} vé · {formatVnd(b.totalAmount)}
                  {b.status !== 'VALID' && ' · Đã hủy'}
                </p>
              </div>
              <Link to={`/tickets/${b.bookingId}`} className="btn btn-outline">
                Xem vé
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
