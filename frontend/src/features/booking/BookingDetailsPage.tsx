import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonRows,
  SkeletonText,
} from '../../shared/components/Skeleton/Skeleton.js';
import { formatShowtime, formatVnd, roomLabel } from '../../shared/utils/format.js';
import { getBooking } from './bookingApi.js';
import type { Booking } from './bookingApi.js';
import { BOOKING_ACTIONS } from './bookingExtensions.js';
import { errorMessage, isUnauthenticated } from './errorMessages.js';
import { StatusBadge } from './StatusBadge.js';
import { TicketList } from './TicketList.js';

type Load =
  { state: 'loading' } | { state: 'ready'; booking: Booking } | { state: 'error'; message: string };

/** UC09 steps 4-5: the full details of one booking, with the QR e-ticket of every seat. */
export function BookingDetailsPage({ bookingId }: { bookingId: string }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const reload = () => setAttempt((n) => n + 1);

  useEffect(() => {
    let active = true;
    getBooking(bookingId)
      .then((booking) => active && setLoad({ state: 'ready', booking }))
      .catch((error: unknown) => {
        if (!active) return;
        const here = encodeURIComponent(`/history/${bookingId}`);
        if (isUnauthenticated(error)) navigate(`/login?next=${here}`, true);
        else setLoad({ state: 'error', message: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [bookingId, attempt]);

  if (load.state === 'loading')
    return (
      <section className="auth-card wide">
        <SkeletonRegion label="Đang tải chi tiết đơn vé…">
          <SkeletonBlock height="1.75rem" width="55%" className="skeleton-gap" />
          <SkeletonText lines={3} />
          <SkeletonRows rows={2} height="4rem" />
        </SkeletonRegion>
      </section>
    );

  if (load.state === 'error')
    return (
      <section className="auth-card wide" aria-labelledby="booking-title">
        <h1 id="booking-title">Chi tiết đơn vé</h1>
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>Không thể hiển thị đơn vé
          </strong>
          <p>{load.message}</p>
        </div>
        <div className="checkout-actions">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setLoad({ state: 'loading' });
              reload();
            }}
          >
            Thử lại
          </Button>
          <Link to="/history" className="btn btn-outline">
            Về lịch sử đặt vé
          </Link>
        </div>
      </section>
    );

  const { booking } = load;
  const refundState = booking.refund?.status === 'COMPLETED' ? 'đã hoàn' : 'đang xử lý';
  return (
    <section className="auth-card wide eticket" aria-labelledby="booking-title">
      <Link to="/history" className="back-link">
        ← Lịch sử đặt vé
      </Link>
      <div className="booking-head">
        <h1 id="booking-title">{booking.movieTitle}</h1>
        <StatusBadge status={booking.displayStatus} />
      </div>

      {booking.displayStatus === 'CANCELLED' && (
        <div className="notice notice-error" role="status">
          <strong>
            <span aria-hidden="true">(✕) </span>Đơn vé đã hủy
          </strong>
          <p>
            {booking.cancelledAt && `Hủy lúc ${formatShowtime(booking.cancelledAt)}. `}
            Các mã QR của đơn vé này đã bị vô hiệu hóa.
          </p>
          {booking.refund && (
            <p>
              Hoàn tiền: <strong>{formatVnd(booking.refund.amount)}</strong> ({refundState}).
            </p>
          )}
        </div>
      )}
      {booking.displayStatus === 'PAST' && (
        <p className="notice notice-warning" role="status">
          Suất chiếu đã kết thúc.
        </p>
      )}

      <p className="checkout-meta">
        {formatShowtime(booking.startTime)} · {roomLabel(booking.roomName)} ({booking.screenType})
      </p>
      <p className="checkout-meta">
        Mã đặt vé <strong>{booking.bookingCode}</strong> · Đặt lúc{' '}
        {formatShowtime(booking.createdAt)}
      </p>
      <p className="checkout-meta">
        Tổng cộng <strong>{formatVnd(booking.totalAmount)}</strong>
      </p>
      {booking.displayStatus === 'VALID' && (
        <p className="checkout-meta">Vui lòng xuất trình mã QR tại quầy.</p>
      )}

      <TicketList tickets={booking.tickets} />

      {/* UC09 extension point "Booking details displayed": see bookingExtensions.tsx (UC10). */}
      {BOOKING_ACTIONS.length > 0 && (
        <div className="booking-actions">
          {BOOKING_ACTIONS.map((Action, i) => (
            <Action key={i} booking={booking} reload={reload} />
          ))}
        </div>
      )}
    </section>
  );
}
