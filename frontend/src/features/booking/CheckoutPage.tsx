import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import {
  formatCountdown,
  roomLabel,
  formatShowtime,
  formatVnd,
  seatTypeLabel,
} from '../../shared/utils/format.js';
import { cancelPayment, getPaymentSummary, pay, seatSelectionPath } from './bookingApi.js';
import type { PaymentMethod, PaymentSummary } from './bookingApi.js';
import { errorCode, errorMessage, isUnauthenticated } from './errorMessages.js';
import { useCountdown } from './useCountdown.js';

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'MOMO', label: 'Ví MoMo' },
  { value: 'ZALOPAY_VNPAY_QR', label: 'ZaloPay / VNPAY QR' },
  { value: 'SIMULATED_ATM', label: 'Thẻ ATM mô phỏng' },
];
// Network-level problems keep the page usable; the same idempotency key makes a retry safe.
// Demo switch for UC08 A1 (failed payment). Visible in dev builds or when explicitly enabled.
const SHOW_SIMULATION = import.meta.env.DEV || import.meta.env.VITE_PAYMENT_SIMULATION === 'true';
const RETRYABLE = new Set(['NETWORK_ERROR', 'REQUEST_PENDING', 'UNKNOWN']);

type Load =
  | { state: 'loading' }
  | { state: 'ready'; summary: PaymentSummary }
  | { state: 'blocked'; message: string };

/** UC08 steps 3-8. The hold ID comes from the URL; everything shown is read from the server. */
export function CheckoutPage({ holdId }: { holdId: string }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  useEffect(() => {
    let active = true;
    getPaymentSummary(holdId)
      .then((summary) => active && setLoad({ state: 'ready', summary }))
      .catch((error: unknown) => {
        if (!active) return;
        if (isUnauthenticated(error)) navigate('/login', true);
        else setLoad({ state: 'blocked', message: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [holdId]);

  if (load.state === 'loading')
    return (
      <p className="center-note" role="status">
        Đang tải thông tin thanh toán…
      </p>
    );
  if (load.state === 'blocked')
    return (
      <section className="auth-card wide">
        <h1>Thanh toán</h1>
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>Không thể thanh toán
          </strong>
          <p>{load.message}</p>
        </div>
        <Link to="/" className="btn btn-primary">
          Về trang chủ
        </Link>
      </section>
    );
  return <CheckoutForm summary={load.summary} />;
}

type Ended = { kind: 'failed' } | { kind: 'blocked'; message: string };

function CheckoutForm({ summary }: { summary: PaymentSummary }) {
  const [method, setMethod] = useState<PaymentMethod>('MOMO');
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ended, setEnded] = useState<Ended | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // One key per page and operation: a double click or a retry after a lost response replays
  // the stored outcome on the server instead of creating a second booking.
  const [payKey] = useState(() => crypto.randomUUID());
  const [cancelKey] = useState(() => crypto.randomUUID());
  const remaining = useCountdown(summary.expiresAt, summary.serverTime);
  const expired = remaining === 0;
  const backToSeats = seatSelectionPath(summary.showtimeId);

  function handleError(error: unknown) {
    if (isUnauthenticated(error)) return navigate('/login', true);
    if (RETRYABLE.has(errorCode(error))) return setToast(errorMessage(error));
    setEnded({ kind: 'blocked', message: errorMessage(error) });
  }

  async function submit() {
    setSubmitting(true);
    setToast(null);
    try {
      const result = await pay({
        holdId: summary.holdId,
        method,
        idempotencyKey: payKey,
        ...(SHOW_SIMULATION && simulateFailure ? { simulate: 'FAILURE' as const } : {}),
      });
      if (result.result === 'SUCCESS' && result.bookingId)
        navigate(`/tickets/${result.bookingId}`, true);
      else setEnded({ kind: 'failed' });
    } catch (error) {
      handleError(error);
    } finally {
      setSubmitting(false);
    }
  }

  async function cancel() {
    setSubmitting(true);
    setToast(null);
    try {
      await cancelPayment({ holdId: summary.holdId, idempotencyKey: cancelKey });
      navigate(backToSeats);
    } catch (error) {
      handleError(error);
    } finally {
      setSubmitting(false);
    }
  }

  if (ended)
    return (
      <section className="auth-card wide">
        <h1>Thanh toán</h1>
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(✕) </span>
            {ended.kind === 'failed' ? 'Thanh toán không thành công' : 'Không thể thanh toán'}
          </strong>
          <p>
            {ended.kind === 'failed'
              ? 'Giao dịch không được chấp nhận và bạn chưa bị trừ tiền. Ghế đã được nhả, vui lòng chọn lại ghế.'
              : ended.message}
          </p>
        </div>
        <div className="checkout-actions">
          <Link to={backToSeats} className="btn btn-primary">
            Chọn lại ghế
          </Link>
          <Link to="/" className="btn btn-outline">
            Về trang chủ
          </Link>
        </div>
      </section>
    );

  return (
    <section className="auth-card wide checkout" aria-labelledby="checkout-title">
      <h1 id="checkout-title">Thanh toán</h1>

      <p className="checkout-movie">{summary.movieTitle}</p>
      <p className="checkout-meta">
        {formatShowtime(summary.startTime)} · {roomLabel(summary.roomName)} ({summary.screenType})
      </p>

      <p
        className={`hold-timer${remaining !== null && remaining < 60_000 ? ' is-urgent' : ''}`}
        role="timer"
      >
        Thời gian giữ ghế còn lại{' '}
        <strong>{remaining === null ? '--:--' : formatCountdown(remaining)}</strong>
      </p>

      <ul className="seat-lines">
        {summary.items.map((item) => (
          <li key={item.seatId}>
            <span>
              Ghế {item.seatLabel} · {seatTypeLabel(item.seatType)}
            </span>
            <span>{formatVnd(item.unitPrice)}</span>
          </li>
        ))}
        <li className="seat-lines-total">
          <span>Tổng cộng</span>
          <span>{formatVnd(summary.totalAmount)}</span>
        </li>
      </ul>

      <fieldset className="pay-methods" disabled={submitting || expired}>
        <legend>Phương thức thanh toán</legend>
        {METHODS.map((m) => (
          <label key={m.value} className="pay-method">
            <input
              type="radio"
              name="payment-method"
              value={m.value}
              checked={method === m.value}
              onChange={() => setMethod(m.value)}
            />
            <span>{m.label}</span>
          </label>
        ))}
        <p className="pay-note">Thanh toán mô phỏng: không cần nhập thông tin thẻ.</p>
        {SHOW_SIMULATION && (
          <label className="check">
            <input
              type="checkbox"
              checked={simulateFailure}
              onChange={(e) => setSimulateFailure(e.target.checked)}
            />
            Mô phỏng giao dịch thất bại (chỉ dùng khi demo/kiểm thử)
          </label>
        )}
      </fieldset>

      {expired && (
        <Toast
          variant="warning"
          message="Đã hết thời gian giữ ghế. Ghế sẽ được nhả, vui lòng chọn lại ghế."
        />
      )}
      {toast && <Toast variant="error" message={toast} onDismiss={() => setToast(null)} />}

      <div className="checkout-actions">
        <Button
          type="button"
          onClick={() => void submit()}
          loading={submitting}
          disabled={expired || remaining === null}
        >
          Xác nhận thanh toán
        </Button>
        {expired ? (
          <Link to={backToSeats} className="btn btn-outline">
            Chọn lại ghế
          </Link>
        ) : (
          <Button
            type="button"
            variant="outline"
            onClick={() => void cancel()}
            disabled={submitting}
          >
            Hủy
          </Button>
        )}
      </div>
    </section>
  );
}
