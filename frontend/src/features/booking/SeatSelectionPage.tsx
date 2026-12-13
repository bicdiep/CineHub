import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { ApiError } from '../../shared/api/http.js';
import { Button } from '../../shared/components/Button/Button.js';
import { Seat, SeatIcon } from '../../shared/components/Seat/Seat.js';
import type { SeatStatus } from '../../shared/components/Seat/Seat.js';
import { SeatMapSkeleton, SkeletonRegion } from '../../shared/components/Skeleton/Skeleton.js';
import { StepIndicator } from '../../shared/components/StepIndicator/StepIndicator.js';
import { formatDate, formatPrice, roomLabel } from '../../shared/utils/format.js';
import { newUuid } from '../../shared/utils/uuid.js';
import { useAuth } from '../auth/AuthContext.js';
import { LoadError } from '../catalog/LoadError.js';
import { HOLD_PARAM, checkoutPath, seatSelectionPath } from './bookingPaths.js';
import { createHold, fetchHold, releaseHold } from './seatHoldApi.js';
import type { Hold, SeatMap, SeatMapSeat } from './seatHoldApi.js';
import {
  MAX_SEAT_UNITS,
  SEAT_TYPE_LABEL,
  formatCountdown,
  isSelectable,
  labelsOf,
  lostSeats,
  pricesByType,
  rowsOf,
  seatLabel,
  sumAmounts,
} from './seatMap.js';
import { useCountdown } from './useCountdown.js';
import { useSeatMap } from './useSeatMap.js';

const vnd = (amount: string) => formatPrice(Number(amount));
const errorCode = (error: unknown) => (error instanceof ApiError ? error.code : 'UNKNOWN');
const isUnauthenticated = (error: unknown) =>
  error instanceof ApiError && (error.status === 401 || error.code === 'CSRF_INVALID');

type Tone = 'error' | 'warning' | 'info' | 'success';
type Notice = { tone: Tone; title: string; text?: string };
const ICON: Record<Tone, string> = { error: '(!)', warning: '(!)', info: '(i)', success: '(✓)' };

/** UC07 A2: the 10 minutes ended before payment; the seats are released. */
const EXPIRED_NOTICE: Notice = {
  tone: 'warning',
  title: 'Đã hết thời gian giữ ghế',
  text: 'Bạn chưa thanh toán trong 10 phút nên ghế đã được nhả. Vui lòng chọn lại ghế.',
};

/** The hold ID is kept in the URL so that a reload restores the hold and its deadline. */
function setHoldParam(showtimeId: string, holdId: string | null) {
  const path = seatSelectionPath(showtimeId);
  window.history.replaceState(null, '', holdId ? `${path}?${HOLD_PARAM}=${holdId}` : path);
}
/** UC07 A4: after login the customer comes back to the seating chart of the same showtime. */
function goToLogin() {
  const here = window.location.pathname + window.location.search;
  navigate(`/login?next=${encodeURIComponent(here)}`, true);
}

/** Step 3/5 of the booking flow: UC07 Select Seats & Hold 10 min (included by UC08). */
export function SeatSelectionPage({ showtimeId }: { showtimeId: string }) {
  const { session, loading } = useAuth();

  // UC06 A4 / UC08 A6: booking needs a logged-in Customer. Wait for the session to be restored
  // on reload (F5) before deciding, or a logged-in customer is sent to the login page.
  useEffect(() => {
    if (!loading && !session) goToLogin();
  }, [loading, session]);
  if (loading || !session) return null;
  if (session.role !== 'CUSTOMER')
    return (
      <div className="booking-page">
        <StepIndicator current={3} />
        <NoticeBox
          notice={{
            tone: 'warning',
            title: 'Chỉ tài khoản khách hàng mới có thể đặt vé.',
            text: 'Vui lòng đăng nhập bằng tài khoản khách hàng để chọn ghế.',
          }}
        />
      </div>
    );
  return <SeatSelection showtimeId={showtimeId} />;
}

function NoticeBox({ notice }: { notice: Notice }) {
  return (
    <div
      className={`notice notice-${notice.tone}`}
      role={notice.tone === 'error' || notice.tone === 'warning' ? 'alert' : 'status'}
    >
      <strong>
        <span aria-hidden="true">{ICON[notice.tone]} </span>
        {notice.title}
      </strong>
      {notice.text && <p>{notice.text}</p>}
    </div>
  );
}

function SeatSelection({ showtimeId }: { showtimeId: string }) {
  const { load, refresh } = useSeatMap(showtimeId);
  const [selected, setSelected] = useState<string[]>([]);
  const [hold, setHold] = useState<Hold | null>(null);
  const [restoring, setRestoring] = useState(
    () => !!new URLSearchParams(window.location.search).get(HOLD_PARAM),
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  // One idempotency key per selection: a retry of the same seats replays the stored outcome.
  const holdKey = useRef<{ seats: string; key: string } | null>(null);

  const map = load.status === 'ready' ? load.map : null;

  // Reload or "back" from the payment page: restore the hold without extending its deadline.
  useEffect(() => {
    const holdId = new URLSearchParams(window.location.search).get(HOLD_PARAM);
    if (!holdId) return;
    let active = true;
    fetchHold(holdId)
      .then((h) => {
        if (!active) return;
        if (h.showtimeId !== showtimeId) return setHoldParam(showtimeId, null);
        if (h.status === 'ACTIVE' && h.remainingSeconds > 0) return setHold(h);
        setHoldParam(showtimeId, null);
        // An ACTIVE hold with no time left is expired, even before the worker has closed it.
        if (h.status === 'EXPIRED' || h.status === 'ACTIVE') setNotice(EXPIRED_NOTICE);
        else if (h.status === 'CONVERTED')
          setNotice({
            tone: 'info',
            title: 'Lượt giữ ghế này đã được thanh toán.',
            text: 'Bạn có thể xem vé trong Lịch sử đặt vé.',
          });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isUnauthenticated(error)) return goToLogin();
        setHoldParam(showtimeId, null);
      })
      .finally(() => active && setRestoring(false));
    return () => {
      active = false;
    };
  }, [showtimeId]);

  // Keep the hold ID in the URL (an external system) in step with the held state.
  useEffect(() => {
    if (!restoring) setHoldParam(showtimeId, hold?.holdId ?? null);
  }, [showtimeId, hold, restoring]);

  const endHold = useCallback((next: Notice) => {
    setHold(null);
    setSelected([]);
    setNotice(next);
  }, []);

  // UC07 A2: the 10 minutes are over before payment. The server releases the seats by itself;
  // the release call only makes it immediate (it is idempotent and never touches sold seats).
  const onExpired = useCallback(() => {
    if (hold) void releaseHold(hold.holdId, newUuid()).catch(() => undefined);
    endHold(EXPIRED_NOTICE);
    refresh();
  }, [hold, endHold, refresh]);

  // Each refreshed map is compared once with the selection and the hold, during render
  // (https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes).
  const [checkedMap, setCheckedMap] = useState<SeatMap | null>(null);
  if (map && map !== checkedMap) {
    setCheckedMap(map);
    if (!hold) {
      // UC07 A1 at step 3: a selected seat was held or sold by another customer meanwhile.
      const lost = lostSeats(selected, map.seats);
      if (lost.length) {
        setSelected(selected.filter((id) => !lost.includes(id)));
        setNotice({
          tone: 'error',
          title: `Ghế ${labelsOf(lost, map.seats)} vừa được khách khác giữ hoặc đã bán.`,
          text: 'Ghế này đã được bỏ khỏi lựa chọn của bạn. Vui lòng chọn ghế khác.',
        });
      }
    } else if (map.serverTime > hold.serverTime && map.serverTime < hold.expiresAt) {
      // The hold ended elsewhere (paid or cancelled in another tab, logout). After the deadline
      // the countdown reports A2 instead.
      const byId = new Map(map.seats.map((s) => [s.seatId, s]));
      const intact = hold.items.every((item) => {
        const seat = byId.get(item.seatId);
        return seat?.state === 'HELD' && seat.heldByMe;
      });
      if (!intact)
        endHold({
          tone: 'info',
          title: 'Lượt giữ ghế không còn hiệu lực.',
          text: 'Ghế có thể đã được thanh toán hoặc hủy ở một cửa sổ khác. Vui lòng chọn lại ghế nếu bạn muốn đặt tiếp.',
        });
    }
  }

  function toggle(seat: SeatMapSeat) {
    if (selected.includes(seat.seatId)) {
      setSelected(selected.filter((id) => id !== seat.seatId));
      if (notice?.tone === 'warning') setNotice(null);
      return;
    }
    // UC07 A5: the extra seat is not accepted and the current selection is kept.
    if (selected.length >= MAX_SEAT_UNITS) {
      setNotice({
        tone: 'warning',
        title: `Bạn chỉ có thể chọn tối đa ${MAX_SEAT_UNITS} ghế cho mỗi lần đặt vé.`,
        text: 'Hãy bỏ chọn một ghế hoặc tiếp tục với các ghế đã chọn. Ghế đôi được tính là 1 ghế.',
      });
      return;
    }
    setNotice(null);
    setSelected([...selected, seat.seatId]);
  }

  // UC07 steps 6-7: confirm the selection, then the server holds all seats or none.
  async function confirm() {
    // Ignore a double click while the hold request is still in flight.
    if (busy || !map || !selected.length) return;
    const seats = [...selected].sort().join(',');
    if (holdKey.current?.seats !== seats) holdKey.current = { seats, key: newUuid() };
    setBusy(true);
    setNotice(null);
    try {
      const created = await createHold(showtimeId, selected, holdKey.current.key);
      holdKey.current = null;
      // UC07 step 8 / wireframe 06 -> 07: "Tiếp tục" opens the payment page, which shows the
      // countdown. The hold ID stays in this page's URL, so "back" restores the held seats
      // with the same deadline (and Hủy releases them, UC07 A3).
      setHoldParam(showtimeId, created.holdId);
      navigate(checkoutPath(created.holdId));
    } catch (error) {
      handleHoldError(error, map);
    } finally {
      setBusy(false);
    }
  }

  function handleHoldError(error: unknown, current: SeatMap) {
    if (isUnauthenticated(error)) return goToLogin(); // UC07 A4
    const code = errorCode(error);
    if (code === 'SEAT_CONFLICT') {
      // UC07 A1 at step 7: nothing was held; show which seats are gone.
      const raw = error instanceof ApiError ? error.details.unavailableSeatIds : undefined;
      const gone = Array.isArray(raw) ? raw.map(String) : [];
      setSelected((s) => s.filter((id) => !gone.includes(id)));
      holdKey.current = null;
      refresh();
      return setNotice({
        tone: 'error',
        title: gone.length
          ? `Ghế ${labelsOf(gone, current.seats)} không còn trống.`
          : 'Một số ghế bạn chọn không còn trống.',
        text: 'Chưa có ghế nào được giữ. Sơ đồ ghế đã được làm mới, vui lòng chọn ghế khác.',
      });
    }
    if (code === 'IDEMPOTENCY_KEY_REUSED') holdKey.current = null;
    if (code === 'SHOWTIME_UNAVAILABLE' || code === 'INVALID_SEATS') refresh();
    setNotice({ tone: 'error', title: HOLD_ERRORS[code] ?? HOLD_ERRORS.UNKNOWN });
  }

  // UC07 A3 after step 7: release the seats at once and go back to the movie details.
  async function cancelHold() {
    if (!hold || !map) return;
    setBusy(true);
    setNotice(null);
    try {
      await releaseHold(hold.holdId, newUuid());
    } catch (error) {
      if (isUnauthenticated(error)) return goToLogin();
      const code = errorCode(error);
      if (code !== 'HOLD_NOT_FOUND') {
        setBusy(false);
        if (code === 'HOLD_NOT_ACTIVE')
          return endHold({
            tone: 'info',
            title: 'Lượt giữ ghế này đã được thanh toán, không thể hủy tại đây.',
          });
        return setNotice({ tone: 'error', title: HOLD_ERRORS[code] ?? HOLD_ERRORS.UNKNOWN });
      }
    }
    const movieId = map.showtime.movieId;
    navigate(movieId ? `/movies/${encodeURIComponent(movieId)}` : '/');
  }

  if (load.status === 'loading' || restoring)
    return (
      <div className="booking-page">
        <StepIndicator current={3} />
        <SkeletonRegion label="Đang tải sơ đồ ghế…">
          <SeatMapSkeleton />
        </SkeletonRegion>
      </div>
    );
  if (load.status === 'error')
    return (
      <div className="booking-page">
        <StepIndicator current={3} />
        {load.code === 'SHOWTIME_NOT_FOUND' ? (
          <NoticeBox notice={{ tone: 'error', title: 'Không tìm thấy suất chiếu này.' }} />
        ) : (
          <LoadError message="Không tải được sơ đồ ghế." onRetry={refresh} />
        )}
        <Link to="/" className="text-link">
          Về danh sách phim
        </Link>
      </div>
    );

  const { showtime, bookable } = load.map;
  return (
    <div className="booking-page seat-page">
      {/* Wireframe 06: round back button and title on one row, then the 5-step indicator. */}
      <div className="seat-topbar">
        <Link
          to={showtime.movieId ? `/movies/${encodeURIComponent(showtime.movieId)}/showtimes` : '/'}
          className="seat-topbar-back"
          ariaLabel="Quay lại: Suất chiếu"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="seat-icon">
            <path
              d="M15 5l-7 7 7 7"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </Link>
        <h1 className="page-title">Chọn ghế</h1>
      </div>
      <StepIndicator current={3} />
      <p className="seat-showtime">
        <span>
          {showtime.movieTitle ?? 'Suất chiếu'} · {showtime.screenType}
        </span>
        <span>
          {formatDate(showtime.date)} · {showtime.time} · {roomLabel(showtime.roomName)}
        </span>
      </p>

      {hold && <HoldTimer hold={hold} onExpired={onExpired} />}
      {!bookable && !hold && (
        <NoticeBox
          notice={{
            tone: 'warning',
            title: 'Suất chiếu đã bắt đầu hoặc không còn mở bán.',
            text: 'Vui lòng chọn một suất chiếu khác.',
          }}
        />
      )}
      {load.stale && (
        <p className="seat-stale" role="status">
          <span aria-hidden="true">(!) </span>Mất kết nối, sơ đồ ghế có thể chưa cập nhật. Đang thử
          lại…
        </p>
      )}

      <div className="seat-layout">
        <SeatChart
          map={load.map}
          selected={selected}
          hold={hold}
          onToggle={hold || !bookable ? undefined : toggle}
        />
        {hold ? (
          <SeatSummary
            lines={heldLines(hold, load.map.seats)}
            total={hold.totalAmount}
            emptyText=""
            notice={notice}
          >
            <div className="seat-summary-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => void cancelHold()}
                loading={busy}
              >
                Hủy
              </Button>
              <Button
                type="button"
                onClick={() => navigate(checkoutPath(hold.holdId))}
                disabled={busy}
              >
                Tiếp tục thanh toán
              </Button>
            </div>
          </SeatSummary>
        ) : (
          <SeatSummary
            lines={selectedLines(selected, load.map.seats)}
            emptyText={`Chạm vào ghế trống để chọn, tối đa ${MAX_SEAT_UNITS} ghế.`}
            notice={notice}
          >
            <Button
              type="button"
              onClick={() => void confirm()}
              loading={busy}
              disabled={!bookable || !selected.length}
            >
              Tiếp tục
            </Button>
          </SeatSummary>
        )}
      </div>
    </div>
  );
}

/** Every error code of the hold and release endpoints (docs/api/SEAT_HOLDING_API_CONTRACT.md). */
const HOLD_ERRORS: Record<string, string> & { UNKNOWN: string } = {
  SHOWTIME_UNAVAILABLE: 'Suất chiếu đã bắt đầu hoặc không còn mở bán. Chưa có ghế nào được giữ.',
  SHOWTIME_NOT_FOUND: 'Không tìm thấy suất chiếu này. Chưa có ghế nào được giữ.',
  INVALID_SEATS: 'Một số ghế đã chọn không còn sử dụng được. Vui lòng chọn ghế khác.',
  INVALID_INPUT: `Lựa chọn ghế không hợp lệ (từ 1 đến ${MAX_SEAT_UNITS} ghế). Chưa có ghế nào được giữ.`,
  PRICE_UNAVAILABLE: 'Chưa có giá vé cho loại ghế đã chọn. Vui lòng chọn ghế khác.',
  FORBIDDEN: 'Chỉ tài khoản khách hàng mới có thể đặt vé.',
  CUSTOMER_REQUIRED: 'Chỉ tài khoản khách hàng mới có thể đặt vé.',
  ORIGIN_NOT_ALLOWED: 'Yêu cầu bị từ chối vì không đến từ trang CineHub. Vui lòng tải lại trang.',
  REQUEST_PENDING: 'Yêu cầu đang được xử lý. Vui lòng thử lại sau giây lát.',
  IDEMPOTENCY_KEY_REUSED: 'Lựa chọn ghế đã thay đổi. Vui lòng nhấn Tiếp tục một lần nữa.',
  NETWORK_ERROR: 'Mất kết nối tới máy chủ. Vui lòng thử lại; ghế sẽ không bị giữ hai lần.',
  HOLD_NOT_FOUND: 'Không tìm thấy lượt giữ ghế.',
  UNKNOWN: 'Đã có lỗi xảy ra. Vui lòng thử lại.',
};

function SeatChart({
  map,
  selected,
  hold,
  onToggle,
}: {
  map: SeatMap;
  selected: string[];
  hold: Hold | null;
  onToggle?: (seat: SeatMapSeat) => void;
}) {
  const chosen = useMemo(() => new Set(selected), [selected]);
  const mine = useMemo(() => new Set(hold?.items.map((i) => i.seatId)), [hold]);
  const rows = useMemo(() => rowsOf(map.seats), [map.seats]);
  const cols = useMemo(
    () => Array.from({ length: map.showtime.gridCols }, (_, i) => i + 1),
    [map.showtime.gridCols],
  );
  const availableCount = useMemo(
    () => map.seats.filter((s) => isSelectable(s)).length,
    [map.seats],
  );
  const selectedCount = hold ? hold.items.length : selected.length;

  function statusOf(seat: SeatMapSeat): SeatStatus {
    if (mine.has(seat.seatId)) return 'mine';
    if (chosen.has(seat.seatId)) return 'selected';
    if (seat.state === 'HELD') return seat.heldByMe ? 'mine' : 'held';
    if (seat.state === 'SOLD') return 'sold';
    return isSelectable(seat) ? 'available' : 'disabled';
  }

  return (
    <section className="seat-chart-area" aria-labelledby="seat-chart-title">
      <h2 id="seat-chart-title" className="visually-hidden">
        Sơ đồ ghế
      </h2>
      <div className="seat-auditorium-meta" aria-label="Thông tin phòng chiếu">
        <span>
          Tổng: <strong>{map.seats.length}</strong> ghế
        </span>
        <span>
          Còn trống: <strong>{availableCount}</strong> ghế
        </span>
        <span>
          Đang chọn: <strong>{selectedCount}</strong>/{MAX_SEAT_UNITS}
        </span>
      </div>
      <div className="seat-screen" aria-hidden="true">
        <span className="seat-screen-curve" />
        Màn hình chiếu
      </div>
      {map.showtime.gridCols >= 6 && (
        <p className="seat-scroll-hint">Vuốt ngang để xem hết các ghế trong hàng.</p>
      )}
      <div className="seat-chart-scroll">
        <div
          className="seat-chart"
          role="group"
          aria-label="Sơ đồ ghế, chọn ghế còn trống"
          style={{
            gridTemplateColumns: `var(--seat-row-label) repeat(${map.showtime.gridCols}, var(--seat-size)) var(--seat-row-label)`,
          }}
        >
          {cols.map((col) => (
            <span
              key={`col-${col}`}
              className="seat-col-label"
              style={{ gridRow: 1, gridColumn: col + 1 }}
              aria-hidden="true"
            >
              {col}
            </span>
          ))}
          {rows.map((row) => (
            <span
              key={`row-l-${row.gridRow}`}
              className="seat-row-label"
              style={{ gridRow: row.gridRow + 1, gridColumn: 1 }}
              aria-hidden="true"
            >
              {row.label}
            </span>
          ))}
          {rows.map((row) => (
            <span
              key={`row-r-${row.gridRow}`}
              className="seat-row-label seat-row-label-right"
              style={{ gridRow: row.gridRow + 1, gridColumn: map.showtime.gridCols + 2 }}
              aria-hidden="true"
            >
              {row.label}
            </span>
          ))}
          {map.seats.map((seat) => (
            <Seat
              key={seat.seatId}
              label={seatLabel(seat)}
              variant={seat.seatType}
              status={statusOf(seat)}
              description={
                seat.unitPrice === null
                  ? SEAT_TYPE_LABEL[seat.seatType]
                  : `${SEAT_TYPE_LABEL[seat.seatType]}, ${vnd(seat.unitPrice)}`
              }
              gridRow={seat.gridRow + 1}
              gridColumn={seat.gridCol + 1}
              colSpan={seat.colSpan}
              onToggle={onToggle ? () => onToggle(seat) : undefined}
            />
          ))}
        </div>
      </div>
      <SeatLegend seats={map.seats} />
    </section>
  );
}

const SEAT_TYPE_SHORT: Record<SeatMapSeat['seatType'], string> = {
  STANDARD: 'Thường',
  VIP: 'VIP',
  COUPLE: 'Đôi',
};

/** Wireframe 06 legend: seat types with prices, then Đã bán · Đang chọn · Đang được giữ. */
function SeatLegend({ seats }: { seats: SeatMapSeat[] }) {
  return (
    <div className="seat-legend" role="group" aria-label="Chú thích">
      <ul>
        {pricesByType(seats).map(({ seatType, price }) => (
          <li key={seatType}>
            <span className={`legend-swatch seat-${seatType.toLowerCase()}`} aria-hidden="true">
              {seatType === 'VIP' && <SeatIcon name="star" />}
              {seatType === 'COUPLE' && <SeatIcon name="heart" />}
            </span>
            {SEAT_TYPE_SHORT[seatType]} {vnd(price)}
          </li>
        ))}
      </ul>
      <ul>
        <li>
          <span className="legend-swatch is-sold" aria-hidden="true">
            <SeatIcon name="x" />
          </span>
          Đã bán
        </li>
        <li>
          <span className="legend-swatch is-selected" aria-hidden="true" />
          Đang chọn
        </li>
        <li>
          <span className="legend-swatch is-held" aria-hidden="true">
            <SeatIcon name="clock" />
          </span>
          Đang được giữ
        </li>
      </ul>
    </div>
  );
}

interface Line {
  seatId: string;
  label: string;
  seatType: SeatMapSeat['seatType'];
  price: string;
}

function selectedLines(selected: string[], seats: SeatMapSeat[]): Line[] {
  const wanted = new Set(selected);
  return seats
    .filter((s) => wanted.has(s.seatId) && s.unitPrice !== null)
    .map((s) => ({
      seatId: s.seatId,
      label: seatLabel(s),
      seatType: s.seatType,
      price: s.unitPrice!,
    }));
}

function heldLines(hold: Hold, seats: SeatMapSeat[]): Line[] {
  const byId = new Map(seats.map((s) => [s.seatId, s]));
  return hold.items.map((item) => {
    const seat = byId.get(item.seatId);
    return {
      seatId: item.seatId,
      label: seat ? seatLabel(seat) : `#${item.seatId}`,
      seatType: item.seatType,
      price: item.unitPrice,
    };
  });
}

/** "2 Thường × 90.000 đ · 1 VIP × 120.000 đ" (ticket type = seat type, UC07 step 4). */
function breakdown(lines: Line[]): string {
  const groups = new Map<string, { line: Line; count: number }>();
  for (const line of lines) {
    const key = `${line.seatType}:${line.price}`;
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { line, count: 1 });
  }
  return [...groups.values()]
    .map(({ line, count }) => `${count} ${SEAT_TYPE_SHORT[line.seatType]} × ${vnd(line.price)}`)
    .join(' · ');
}

/**
 * UC07 step 5 (wireframe 06 "Sticky summary bar"): the seats with the count out of 8, the ticket
 * types and the total. A bar fixed to the bottom on phones, a sticky card on desktop (§1.3).
 * The messages of UC07 A1-A5 are shown here, next to the action, so they stay in view while the
 * customer touches seats on a long chart (the top of the page is scrolled away on phones).
 */
function SeatSummary({
  lines,
  total,
  emptyText,
  notice,
  children,
}: {
  lines: Line[];
  total?: string;
  emptyText: string;
  notice: Notice | null;
  children: React.ReactNode;
}) {
  const ref = useSummaryHeight();
  const amount = total ?? sumAmounts(lines.map((l) => l.price));
  const seats = lines.length ? `Ghế: ${lines.map((l) => l.label).join(', ')}` : 'Chưa chọn ghế';
  return (
    <aside ref={ref} className="seat-summary" aria-label="Tóm tắt ghế đã chọn">
      {notice && <NoticeBox notice={notice} />}
      <div className="seat-summary-row">
        <p className="seat-summary-text">
          <strong>{`${seats} (${lines.length}/${MAX_SEAT_UNITS})`}</strong>
          <span>{lines.length ? breakdown(lines) : emptyText}</span>
        </p>
        <span className="price seat-summary-total">{vnd(amount)}</span>
      </div>
      {children}
    </aside>
  );
}

/**
 * The summary bar is fixed to the bottom on phones and its height changes with the selection and
 * the message. Its height is published as `--seat-summary-height` on the page, which reserves the
 * same space at the end of the page, so the bar never hides the last seat rows or the legend.
 */
function useSummaryHeight() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = ref.current;
    const page = bar?.closest<HTMLElement>('.seat-page');
    if (!bar || !page || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() =>
      page.style.setProperty('--seat-summary-height', `${bar.offsetHeight}px`),
    );
    observer.observe(bar);
    return () => {
      observer.disconnect();
      page.style.removeProperty('--seat-summary-height');
    };
  }, []);
  return ref;
}

/** UC07 step 7 countdown from the server deadline, styled as wireframe 07 "Giữ chỗ còn lại". */
function HoldTimer({ hold, onExpired }: { hold: Hold; onExpired: () => void }) {
  const remaining = useCountdown(hold.expiresAt, hold.serverTime);
  useEffect(() => {
    if (remaining === 0) onExpired();
  }, [remaining, onExpired]);
  const urgent = remaining !== null && remaining < 60_000;
  return (
    <div className={`seat-timer${urgent ? ' is-urgent' : ''}`} role="timer" aria-live="off">
      <SeatIcon name="clock" />
      <p>
        <span>Giữ chỗ còn lại</span>
        <strong>{remaining === null ? '--:--' : formatCountdown(remaining)}</strong>
      </p>
    </div>
  );
}
