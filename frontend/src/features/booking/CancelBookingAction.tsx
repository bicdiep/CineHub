import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { formatShowtime, formatVnd, seatTypeLabel } from '../../shared/utils/format.js';
import { newUuid } from '../../shared/utils/uuid.js';
import { cancelBooking } from './bookingApi.js';
import type { BookingActionProps } from './bookingExtensions.js';
import { blockOfError, cancelBlockedMessage, cancelErrorMessage } from './cancelMessages.js';
import { errorCode, isUnauthenticated } from './errorMessages.js';

/**
 * UC10 Cancel Ticket, plugged into the UC09 extension point "Booking details displayed".
 *
 * Step 1: "Hủy đơn vé" (a VALID booking only). Steps 2-3: the rule is shown from the details; the
 * server checks it again at step 5. Step 3: a confirmation with every ticket and the refund.
 * Step 4: "Xác nhận hủy" or "Quay lại" (A3: nothing changes). Step 6: a success message and the
 * booking is reloaded, so UC09 shows it as cancelled. A1/A2: the message of the rule that refused.
 * A4: the booking is not changed and the same confirmation can be retried with the same key.
 */
export function CancelBookingAction({ booking, reload }: BookingActionProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<string | null>(null);
  // One key per confirmation: a retry after a lost answer must not cancel (or refund) twice.
  const key = useRef('');
  const heading = useRef<HTMLHeadingElement>(null);
  const dismiss = useCallback(() => setDone(null), []);

  useEffect(() => {
    if (confirming) heading.current?.focus();
  }, [confirming]);

  const toast = done && <Toast variant="success" message={done} onDismiss={dismiss} />;
  // Only a VALID booking can be cancelled; Past and Cancelled bookings have nothing to offer here.
  if (booking.displayStatus !== 'VALID') return <>{toast}</>;

  const { cancellation } = booking;
  const blocked = cancellation.blockedBy ?? 'WITHIN_CUTOFF';
  const refundAmount = cancellation.refundAmount ?? booking.totalAmount;
  const what = `${booking.movieTitle}, ${formatShowtime(booking.startTime)}`;
  const sessionEnded = () =>
    navigate(`/login?next=${encodeURIComponent(`/history/${booking.bookingId}`)}`, true);

  if (!cancellation.allowed) {
    return (
      <>
        {/* A1 / A2: the booking cannot be cancelled now. */}
        <p className="notice notice-warning" role="status">
          <span aria-hidden="true">(!) </span>
          {cancelBlockedMessage(blocked, cancellation.cutoffHours)}
        </p>
        {toast}
      </>
    );
  }

  function open() {
    key.current = newUuid();
    setError('');
    setConfirming(true);
  }

  function back() {
    // A3: the customer declines; nothing was sent, nothing changes.
    setConfirming(false);
    setError('');
  }

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      const result = await cancelBooking(booking.bookingId, key.current);
      setConfirming(false);
      const refunded = formatVnd(result.refund.amount);
      setDone(`Đã hủy đơn vé ${result.bookingCode}. Số tiền hoàn lại: ${refunded}.`);
      reload();
    } catch (err) {
      if (isUnauthenticated(err)) return sessionEnded();
      setError(cancelErrorMessage(err, cancellation.cutoffHours));
      // The rule says no, or the booking is gone: show its real state instead of a stale button.
      if (blockOfError(err) || errorCode(err) === 'BOOKING_NOT_FOUND') {
        setConfirming(false);
        reload();
      }
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !busy) back();
  }

  if (!confirming) {
    return (
      <div className="cancel-action">
        <Button type="button" variant="outline" onClick={open}>
          Hủy đơn vé
        </Button>
        <p className="field-hint">Có thể hủy đến {formatShowtime(cancellation.cutoffAt)}.</p>
        {error && (
          <p className="field-error" role="alert">
            <span aria-hidden="true">(!) </span>
            {error}
          </p>
        )}
        {toast}
      </div>
    );
  }

  return (
    <section
      className="cancel-panel notice notice-warning"
      aria-labelledby="cancel-title"
      onKeyDown={onKeyDown}
    >
      <h2 id="cancel-title" ref={heading} tabIndex={-1} className="profile-section-title">
        Xác nhận hủy đơn vé
      </h2>
      <p>
        Bạn sắp hủy <strong>toàn bộ</strong> đơn vé <strong>{booking.bookingCode}</strong> ({what}).
        Không thể hủy từng vé riêng lẻ.
      </p>
      <ul className="cancel-tickets">
        {booking.tickets.map((ticket) => (
          <li key={ticket.ticketId}>
            Ghế {ticket.seatLabel} · {seatTypeLabel(ticket.seatType)} ·{' '}
            {formatVnd(ticket.unitPrice)}
          </li>
        ))}
      </ul>
      <p>
        Số tiền hoàn lại: <strong>{formatVnd(refundAmount)}</strong>
      </p>
      {error && (
        <p className="field-error" role="alert">
          <span aria-hidden="true">(!) </span>
          {error}
        </p>
      )}
      <div className="checkout-actions">
        <Button type="button" loading={busy} onClick={() => void confirm()}>
          Xác nhận hủy
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={back}>
          Quay lại
        </Button>
      </div>
    </section>
  );
}
