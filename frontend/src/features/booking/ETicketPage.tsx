import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { QrCode } from '../../shared/components/QrCode/QrCode.js';
import { formatShowtime, formatVnd, roomLabel, seatTypeLabel } from '../../shared/utils/format.js';
import { getBooking } from './bookingApi.js';
import type { Booking } from './bookingApi.js';
import { errorMessage, isUnauthenticated } from './errorMessages.js';

type Load =
  { state: 'loading' } | { state: 'ready'; booking: Booking } | { state: 'error'; message: string };

/** UC08 step 9: confirmation with one QR e-ticket per seat unit (a Couple seat is one ticket). */
export function ETicketPage({ bookingId }: { bookingId: string }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  useEffect(() => {
    let active = true;
    getBooking(bookingId)
      .then((booking) => active && setLoad({ state: 'ready', booking }))
      .catch((error: unknown) => {
        if (!active) return;
        if (isUnauthenticated(error)) navigate('/login', true);
        else setLoad({ state: 'error', message: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [bookingId]);

  if (load.state === 'loading')
    return (
      <p className="center-note" role="status">
        Đang tải vé…
      </p>
    );
  if (load.state === 'error')
    return (
      <section className="auth-card wide">
        <h1>Vé điện tử</h1>
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>Không thể hiển thị vé
          </strong>
          <p>{load.message}</p>
        </div>
        <Link to="/" className="btn btn-primary">
          Về trang chủ
        </Link>
      </section>
    );

  const { booking } = load;
  const bookingCancelled = booking.status !== 'VALID';
  return (
    <section className="auth-card wide eticket" aria-labelledby="eticket-title">
      {bookingCancelled ? (
        <div className="notice notice-error" role="status">
          <strong>
            <span aria-hidden="true">(✕) </span>Đơn vé đã hủy
          </strong>
          <p>Mã đặt vé {booking.bookingCode} không còn hiệu lực. Mã QR bên dưới không dùng được.</p>
        </div>
      ) : (
        <div className="notice notice-success" role="status">
          <strong>
            <span aria-hidden="true">✓ </span>Thanh toán thành công
          </strong>
          <p>Mã đặt vé của bạn là {booking.bookingCode}. Vui lòng xuất trình mã QR tại quầy.</p>
        </div>
      )}
      <h1 id="eticket-title">{booking.movieTitle}</h1>
      <p className="checkout-meta">
        {formatShowtime(booking.startTime)} · {roomLabel(booking.roomName)} ({booking.screenType})
      </p>
      <p className="checkout-meta">
        Mã đặt vé <strong>{booking.bookingCode}</strong> · Tổng cộng{' '}
        <strong>{formatVnd(booking.totalAmount)}</strong>
      </p>

      <ul className="ticket-list">
        {booking.tickets.map((ticket) => (
          <li key={ticket.ticketId} className="ticket-card">
            <div>
              <p className="ticket-seat">Ghế {ticket.seatLabel}</p>
              <p className="checkout-meta">
                {seatTypeLabel(ticket.seatType)} · {formatVnd(ticket.unitPrice)}
              </p>
              {ticket.status !== 'VALID' && (
                <p className="field-error">
                  <span aria-hidden="true">(✕) </span>Vé đã hủy
                </p>
              )}
            </div>
            {ticket.status === 'VALID' && (
              <QrCode value={ticket.qrCode} label={`Mã QR vé ghế ${ticket.seatLabel}`} />
            )}
          </li>
        ))}
      </ul>
      <Link to="/" className="btn btn-outline">
        Về trang chủ
      </Link>
    </section>
  );
}
