import { useEffect, useRef, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { ApiError } from '../../shared/api/http.js';
import { QrCode } from '../../shared/components/QrCode/QrCode.js';
import { formatShowtime, formatVnd, roomLabel, seatTypeLabel } from '../../shared/utils/format.js';
import { useAuth } from '../auth/AuthContext.js';
import {
  extractAdminSalesErrorMessage,
  fetchAdminTicketDetail,
  fetchAdminTickets,
} from './adminSalesApi.js';
import type {
  AdminTicketDetail,
  AdminTicketsPage as AdminTicketsPageData,
  TicketAuditStatus,
} from './adminSalesApi.js';

const showtimeText = (iso: string) => formatShowtime(iso).replace(', ', ' ');

function TicketStatusBadge({ status }: { status: TicketAuditStatus }) {
  if (status === 'VALID') {
    return <span className="status-badge is-approved">✓ Hợp lệ</span>;
  }
  return <span className="status-badge is-rejected">✕ Đã hủy</span>;
}

function paymentStatusLabel(status: AdminTicketDetail['paymentStatus']): string {
  switch (status) {
    case 'SUCCESS':
      return 'Thành công';
    case 'FAILURE':
      return 'Thất bại';
    case 'CANCELLED':
      return 'Đã hủy';
    default:
      return 'Chưa có kết quả';
  }
}

function paymentMethodLabel(method: string): string {
  const labels: Record<string, string> = {
    SIMULATED: 'Mô phỏng',
    VNPAY: 'VNPay',
    MOMO: 'Ví MoMo',
    ZALOPAY: 'ZaloPay',
    ZALOPAY_VNPAY_QR: 'ZaloPay / VNPAY QR',
    SIMULATED_ATM: 'Thẻ ATM mô phỏng',
    CASH: 'Tiền mặt',
  };
  return labels[method] ?? method;
}

function refundStatusLabel(status: NonNullable<AdminTicketDetail['refund']>['status']): string {
  return status === 'COMPLETED' ? 'Đã hoàn tiền' : 'Đang xử lý';
}

type ListResult = { key: string } & ({ data: AdminTicketsPageData } | { error: string });
type DetailResult = { ticketId: string } & ({ detail: AdminTicketDetail } | { error: string });

function currentMonthDates(): { from: string; to: string } {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
    new Date(),
  );
  const [year, month] = today.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  return { from: `${today.slice(0, 8)}01`, to: `${today.slice(0, 8)}${lastDay}` };
}

const defaultPeriod = currentMonthDates();

/** UC25 Admin Sold Tickets Audit: read-only details with 20/page pagination. */
export function AdminTicketsPage() {
  const { clearSession } = useAuth();
  const initialParams = new URLSearchParams(window.location.search);
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<'' | TicketAuditStatus>('');
  const [from, setFrom] = useState(initialParams.get('from') || defaultPeriod.from);
  const [to, setTo] = useState(initialParams.get('to') || defaultPeriod.to);
  const [movieId, setMovieId] = useState(initialParams.get('movieId') || '');
  const [roomId, setRoomId] = useState(initialParams.get('roomId') || '');
  const [showtimeId, setShowtimeId] = useState(initialParams.get('showtimeId') || '');
  const [distributorId, setDistributorId] = useState(initialParams.get('distributorId') || '');
  const [ticketType, setTicketType] = useState(
    (initialParams.get('ticketType') ?? '') as '' | 'STANDARD' | 'VIP' | 'COUPLE',
  );
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [listResult, setListResult] = useState<ListResult | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailResult, setDetailResult] = useState<DetailResult | null>(null);
  const ticketListRef = useRef<HTMLUListElement>(null);

  const periodError =
    (from && !to) || (!from && to)
      ? 'Vui lòng chọn cả ngày bắt đầu và ngày kết thúc.'
      : from && to && from > to
        ? 'Ngày bắt đầu phải trước hoặc trùng ngày kết thúc. Vui lòng chọn lại.'
        : '';

  const filterKey = [
    keyword,
    status,
    from,
    to,
    movieId,
    roomId,
    showtimeId,
    distributorId,
    ticketType,
  ].join('|');
  const requestKey = [filterKey, page, attempt].join('|');

  useEffect(() => {
    if (periodError) return;
    let active = true;
    ticketListRef.current?.scrollTo({ top: 0 });
    fetchAdminTickets({
      keyword,
      status,
      from,
      to,
      page,
      movieId,
      roomId,
      showtimeId,
      distributorId,
      ticketType,
    })
      .then((data) => {
        if (!active) return;
        setListResult({ key: requestKey, data });
        setSelectedId((prev) =>
          prev && data.items.some((item) => item.ticketId === prev)
            ? prev
            : (data.items[0]?.ticketId ?? null),
        );
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent('/admin/tickets')}`, true);
          return;
        }
        setListResult({
          key: requestKey,
          error: extractAdminSalesErrorMessage(
            error,
            'Không thể tải danh sách vé đã bán. Vui lòng thử lại.',
          ),
        });
      });
    return () => {
      active = false;
    };
  }, [
    periodError,
    requestKey,
    keyword,
    status,
    from,
    to,
    movieId,
    roomId,
    showtimeId,
    distributorId,
    ticketType,
    page,
    clearSession,
  ]);

  const currentList = listResult?.key === requestKey ? listResult : null;
  const pageData = currentList && 'data' in currentList ? currentList.data : null;
  const totalPages = pageData ? Math.max(1, Math.ceil(pageData.totalItems / pageData.size)) : 1;

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    fetchAdminTicketDetail(selectedId)
      .then((detail) => {
        if (active) setDetailResult({ ticketId: selectedId, detail });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent('/admin/tickets')}`, true);
          return;
        }
        setDetailResult({
          ticketId: selectedId,
          error: extractAdminSalesErrorMessage(
            error,
            'Không thể tải chi tiết vé. Vui lòng thử lại.',
          ),
        });
      });
    return () => {
      active = false;
    };
  }, [selectedId, detailAttempt, clearSession]);

  const filterOptions = listResult && 'data' in listResult ? listResult.data.options : null;
  const selectedRoomName = filterOptions?.rooms.find((r) => r.roomId === roomId)?.roomName;
  const availableShowtimes = (filterOptions?.showtimes ?? []).filter(
    (s) =>
      (!movieId || s.movieId === movieId) && (!selectedRoomName || s.roomName === selectedRoomName),
  );
  const selectedMovieTitle = filterOptions?.movies.find((m) => m.movieId === movieId)?.title;
  const selectedDistributorName = filterOptions?.distributors?.find(
    (d) => d.distributorId === distributorId,
  )?.distributorName;
  const selectedShowtime = filterOptions?.showtimes?.find((s) => s.showtimeId === showtimeId);
  const lastCounts =
    listResult && 'data' in listResult ? listResult.data.counts : { VALID: 0, CANCELLED: 0 };
  const currentDetail = detailResult?.ticketId === selectedId ? detailResult : null;
  const activeAdvancedFilterCount = [
    movieId,
    roomId,
    showtimeId,
    distributorId,
    ticketType,
    from !== defaultPeriod.from || to !== defaultPeriod.to ? 'custom-period' : '',
  ].filter(Boolean).length;

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setKeyword(keywordInput.trim());
  }

  function resetFilters() {
    setKeywordInput('');
    setKeyword('');
    setStatus('');
    setFrom(defaultPeriod.from);
    setTo(defaultPeriod.to);
    setMovieId('');
    setRoomId('');
    setShowtimeId('');
    setDistributorId('');
    setTicketType('');
    setPage(1);
  }

  return (
    <div className="admin-portal admin-sales-portal">
      <header className="admin-header admin-sales-header">
        <div>
          <h1 className="page-title">Tra cứu vé đã bán</h1>
          <p className="page-tagline">
            Kiểm tra vé hợp lệ hoặc đã hủy (20 vé mỗi trang). Chế độ chỉ đọc, không thực hiện hủy
            vé.
          </p>
        </div>
        <Link to="/admin/reports" className="btn btn-outline">
          Thống kê doanh thu
        </Link>
      </header>

      <section
        className="revenue-panel admin-tickets-filters admin-inbox-toolbar"
        aria-label="Tìm kiếm và lọc vé"
      >
        <form className="admin-tickets-search-row" onSubmit={submitSearch}>
          <label className="admin-tickets-keyword-label">
            Từ khóa
            <input
              type="search"
              value={keywordInput}
              placeholder="Mã đặt vé, tên khách, email, tên phim hoặc mã QR…"
              onChange={(e) => setKeywordInput(e.target.value)}
            />
          </label>
          <div className="admin-tickets-search-actions">
            <button type="submit" className="btn btn-primary">
              Tìm kiếm
            </button>
            {(keyword ||
              status ||
              from !== defaultPeriod.from ||
              to !== defaultPeriod.to ||
              movieId ||
              roomId ||
              showtimeId ||
              distributorId ||
              ticketType) && (
              <button
                type="button"
                className="btn btn-quiet admin-icon-button"
                aria-label="Xóa tất cả bộ lọc"
                title="Xóa tất cả bộ lọc"
                onClick={resetFilters}
              >
                <TrashIcon />
                Đặt lại
              </button>
            )}
          </div>
        </form>

        <div className="admin-tickets-filter-row">
          <div className="portal-tabs" role="group" aria-label="Lọc theo trạng thái vé">
            <button
              type="button"
              aria-pressed={status === ''}
              className={`portal-tab-btn ${status === '' ? 'is-active' : ''}`}
              onClick={() => {
                setStatus('');
                setPage(1);
              }}
            >
              Tất cả ({lastCounts.VALID + lastCounts.CANCELLED})
            </button>
            <button
              type="button"
              aria-pressed={status === 'VALID'}
              className={`portal-tab-btn ${status === 'VALID' ? 'is-active' : ''}`}
              onClick={() => {
                setStatus('VALID');
                setPage(1);
              }}
            >
              ✓ Hợp lệ ({lastCounts.VALID})
            </button>
            <button
              type="button"
              aria-pressed={status === 'CANCELLED'}
              className={`portal-tab-btn ${status === 'CANCELLED' ? 'is-active' : ''}`}
              onClick={() => {
                setStatus('CANCELLED');
                setPage(1);
              }}
            >
              ✕ Đã hủy ({lastCounts.CANCELLED})
            </button>
          </div>

          <details className="admin-filter-disclosure">
            <summary
              aria-label={`Bộ lọc nâng cao${activeAdvancedFilterCount ? `, ${activeAdvancedFilterCount} bộ lọc đang áp dụng` : ''}`}
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" width="17" height="17" fill="none">
                <path
                  d="M3 4h14l-5.3 6.1v4.4l-3.4 1.7v-6.1L3 4Z"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Bộ lọc nâng cao</span>
              {activeAdvancedFilterCount > 0 && (
                <span className="admin-filter-summary-values" aria-hidden="true">
                  {activeAdvancedFilterCount}
                </span>
              )}
              <svg
                className="admin-filter-chevron"
                aria-hidden="true"
                viewBox="0 0 20 20"
                width="16"
                height="16"
                fill="none"
              >
                <path
                  d="m5 7.5 5 5 5-5"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </summary>
            <div className="admin-tickets-dates">
              <label>
                Phim
                <select
                  value={movieId}
                  onChange={(e) => {
                    setMovieId(e.target.value);
                    setShowtimeId('');
                    setPage(1);
                  }}
                >
                  <option value="">Tất cả phim</option>
                  {(filterOptions?.movies ?? []).map((movie) => (
                    <option key={movie.movieId} value={movie.movieId}>
                      {movie.title}
                    </option>
                  ))}
                  {movieId && !(filterOptions?.movies ?? []).some((m) => m.movieId === movieId) && (
                    <option value={movieId}>Phim #{movieId}</option>
                  )}
                </select>
              </label>
              <label>
                Phòng
                <select
                  value={roomId}
                  onChange={(e) => {
                    setRoomId(e.target.value);
                    setShowtimeId('');
                    setPage(1);
                  }}
                >
                  <option value="">Tất cả phòng</option>
                  {(filterOptions?.rooms ?? []).map((room) => (
                    <option key={room.roomId} value={room.roomId}>
                      {roomLabel(room.roomName)}
                    </option>
                  ))}
                  {roomId && !(filterOptions?.rooms ?? []).some((r) => r.roomId === roomId) && (
                    <option value={roomId}>Phòng #{roomId}</option>
                  )}
                </select>
              </label>
              <label>
                Nhà phát hành
                <select
                  value={distributorId}
                  onChange={(e) => {
                    setDistributorId(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">Tất cả nhà phát hành</option>
                  {(filterOptions?.distributors ?? []).map((dist) => (
                    <option key={dist.distributorId} value={dist.distributorId}>
                      {dist.distributorName}
                    </option>
                  ))}
                  {distributorId &&
                    !(filterOptions?.distributors ?? []).some(
                      (d) => d.distributorId === distributorId,
                    ) && <option value={distributorId}>Nhà phát hành #{distributorId}</option>}
                </select>
              </label>
              <label>
                Suất chiếu
                <select
                  value={showtimeId}
                  onChange={(e) => {
                    setShowtimeId(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">Tất cả suất chiếu</option>
                  {availableShowtimes.map((s) => (
                    <option key={s.showtimeId} value={s.showtimeId}>
                      {showtimeText(s.startTime)}, {roomLabel(s.roomName)}, {s.movieTitle}
                    </option>
                  ))}
                  {showtimeId && !availableShowtimes.some((s) => s.showtimeId === showtimeId) && (
                    <option value={showtimeId}>Suất chiếu #{showtimeId}</option>
                  )}
                </select>
              </label>
              <label>
                Loại vé
                <select
                  value={ticketType}
                  onChange={(e) => {
                    setTicketType(e.target.value as typeof ticketType);
                    setPage(1);
                  }}
                >
                  <option value="">Tất cả loại vé</option>
                  <option value="STANDARD">Thường</option>
                  <option value="VIP">VIP</option>
                  <option value="COUPLE">Đôi</option>
                </select>
              </label>
              <label>
                Từ ngày thanh toán
                <input
                  type="date"
                  value={from}
                  aria-invalid={Boolean(periodError)}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setPage(1);
                  }}
                />
              </label>
              <label>
                Đến ngày thanh toán
                <input
                  type="date"
                  value={to}
                  aria-invalid={Boolean(periodError)}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setPage(1);
                  }}
                />
              </label>
            </div>
          </details>
        </div>
        {(movieId || roomId || distributorId || showtimeId || ticketType) && (
          <div className="admin-active-filters" role="group" aria-label="Bộ lọc đang áp dụng">
            {movieId && (
              <button
                type="button"
                className="admin-active-filter-chip"
                aria-label={`Bỏ lọc phim ${selectedMovieTitle ?? `#${movieId}`}`}
                onClick={() => {
                  setMovieId('');
                  setPage(1);
                }}
              >
                <span>Phim: {selectedMovieTitle ?? `#${movieId}`}</span>
                <span aria-hidden="true">✕</span>
              </button>
            )}
            {roomId && (
              <button
                type="button"
                className="admin-active-filter-chip"
                aria-label={`Bỏ lọc phòng ${selectedRoomName ? roomLabel(selectedRoomName) : `#${roomId}`}`}
                onClick={() => {
                  setRoomId('');
                  setPage(1);
                }}
              >
                <span>Phòng: {selectedRoomName ? roomLabel(selectedRoomName) : `#${roomId}`}</span>
                <span aria-hidden="true">✕</span>
              </button>
            )}
            {distributorId && (
              <button
                type="button"
                className="admin-active-filter-chip"
                aria-label={`Bỏ lọc nhà phát hành ${selectedDistributorName ?? `#${distributorId}`}`}
                onClick={() => {
                  setDistributorId('');
                  setPage(1);
                }}
              >
                <span>Nhà phát hành: {selectedDistributorName ?? `#${distributorId}`}</span>
                <span aria-hidden="true">✕</span>
              </button>
            )}
            {showtimeId && (
              <button
                type="button"
                className="admin-active-filter-chip"
                aria-label={`Bỏ lọc suất chiếu ${selectedShowtime ? `${showtimeText(selectedShowtime.startTime)} ${selectedShowtime.movieTitle}` : `#${showtimeId}`}`}
                onClick={() => {
                  setShowtimeId('');
                  setPage(1);
                }}
              >
                <span>
                  Suất chiếu:{' '}
                  {selectedShowtime
                    ? `${showtimeText(selectedShowtime.startTime)}, ${roomLabel(selectedShowtime.roomName)}`
                    : `#${showtimeId}`}
                </span>
                <span aria-hidden="true">✕</span>
              </button>
            )}
            {ticketType && (
              <button
                type="button"
                className="admin-active-filter-chip"
                aria-label={`Bỏ lọc loại vé ${seatTypeLabel(ticketType)}`}
                onClick={() => {
                  setTicketType('');
                  setPage(1);
                }}
              >
                <span>Loại vé: {seatTypeLabel(ticketType)}</span>
                <span aria-hidden="true">✕</span>
              </button>
            )}
          </div>
        )}
      </section>

      {periodError ? (
        <div className="distributor-error-box" role="alert">
          <span aria-hidden="true">(!) </span>
          {periodError}
        </div>
      ) : !currentList ? (
        <p className="distributor-note" role="status">
          Đang tải danh sách vé…
        </p>
      ) : 'error' in currentList ? (
        <div className="distributor-error-box" role="alert">
          <span aria-hidden="true">(!) </span>
          {currentList.error}{' '}
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Thử lại
          </button>
        </div>
      ) : pageData && pageData.items.length === 0 ? (
        <div className="revenue-panel">
          <p className="distributor-note" role="status">
            Không tìm thấy vé nào khớp với từ khóa hoặc bộ lọc đã chọn.
          </p>
        </div>
      ) : pageData ? (
        <div className="admin-split">
          <section className="admin-list-col" aria-label="Danh sách vé đã bán">
            <div className="admin-list-heading">
              <strong>{pageData.totalItems} vé</strong>
              <span>
                Trang {pageData.page} / {totalPages} <span aria-hidden="true">|</span> Mới nhất
                trước
              </span>
            </div>
            <ul
              ref={ticketListRef}
              className="admin-list"
              aria-label="Danh sách vé đã bán"
              tabIndex={0}
            >
              {pageData.items.map((item) => {
                const selected = item.ticketId === selectedId;
                return (
                  <li key={item.ticketId} className="admin-ticket-row">
                    <button
                      type="button"
                      className={`admin-list-item${selected ? ' is-selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => setSelectedId(item.ticketId)}
                    >
                      <div className="admin-ticket-item-main">
                        <div className="admin-ticket-item-top">
                          <strong className="admin-ticket-code">{item.bookingCode}</strong>
                          <TicketStatusBadge status={item.status} />
                        </div>
                        <div className="admin-ticket-movie">{item.movieTitle}</div>
                        <div className="admin-ticket-meta">
                          <span>
                            Ghế {item.seatLabel} ({seatTypeLabel(item.seatType)})
                          </span>
                          <span>{roomLabel(item.roomName)}</span>
                          <span>{showtimeText(item.startTime)}</span>
                        </div>
                        <div className="admin-ticket-customer">{item.customerName}</div>
                      </div>
                      <div className="admin-ticket-price">{formatVnd(item.unitPrice)}</div>
                    </button>
                  </li>
                );
              })}
            </ul>
            {totalPages > 1 && (
              <nav className="admin-pagination" aria-label="Phân trang vé đã bán">
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Trang trước
                </button>
                <span className="admin-pagination-info">
                  Trang {pageData.page} / {totalPages}
                </span>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Trang sau
                </button>
              </nav>
            )}
          </section>

          <aside className="revenue-panel admin-detail-card" aria-label="Chi tiết vé đã bán">
            {!selectedId ? (
              <p className="distributor-note">Chọn một vé ở danh sách bên trái để xem chi tiết.</p>
            ) : !currentDetail ? (
              <p className="distributor-note" role="status">
                Đang tải chi tiết vé…
              </p>
            ) : 'error' in currentDetail ? (
              <div className="distributor-error-box" role="alert">
                {currentDetail.error}{' '}
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setDetailResult(null);
                    setDetailAttempt((value) => value + 1);
                  }}
                >
                  Thử lại
                </button>
              </div>
            ) : (
              <div className="admin-ticket-detail">
                <div className="admin-ticket-detail-head">
                  <div>
                    <h2>Chi tiết vé #{currentDetail.detail.ticketId}</h2>
                    <p className="admin-ticket-code">{currentDetail.detail.bookingCode}</p>
                  </div>
                  <TicketStatusBadge status={currentDetail.detail.status} />
                </div>

                <dl className="admin-ticket-dl">
                  <div>
                    <dt>Khách hàng</dt>
                    <dd>{currentDetail.detail.customerName}</dd>
                  </div>
                  <div>
                    <dt>Email</dt>
                    <dd>{currentDetail.detail.customerEmail}</dd>
                  </div>
                  <div>
                    <dt>Số điện thoại</dt>
                    <dd>{currentDetail.detail.customerPhone ?? 'Chưa cập nhật'}</dd>
                  </div>
                  <div>
                    <dt>Phim</dt>
                    <dd>{currentDetail.detail.movieTitle}</dd>
                  </div>
                  <div>
                    <dt>Suất chiếu</dt>
                    <dd>{showtimeText(currentDetail.detail.startTime)}</dd>
                  </div>
                  <div>
                    <dt>Phòng chiếu</dt>
                    <dd>
                      {roomLabel(currentDetail.detail.roomName)} ({currentDetail.detail.screenType})
                    </dd>
                  </div>
                  <div>
                    <dt>Vị trí ghế</dt>
                    <dd>
                      {currentDetail.detail.seatLabel} (
                      {seatTypeLabel(currentDetail.detail.seatType)})
                    </dd>
                  </div>
                  <div>
                    <dt>Giá vé</dt>
                    <dd>{formatVnd(currentDetail.detail.unitPrice)}</dd>
                  </div>
                  <div>
                    <dt>Tổng đơn đặt vé</dt>
                    <dd>{formatVnd(currentDetail.detail.bookingTotalAmount)}</dd>
                  </div>
                  <div>
                    <dt>Thanh toán</dt>
                    <dd>
                      {paymentStatusLabel(currentDetail.detail.paymentStatus)}
                      {currentDetail.detail.paymentMethod
                        ? ` (${paymentMethodLabel(currentDetail.detail.paymentMethod)})`
                        : ''}
                      , {showtimeText(currentDetail.detail.paidAt)}
                    </dd>
                  </div>
                  {currentDetail.detail.cancelledAt && (
                    <div>
                      <dt>Thời điểm hủy</dt>
                      <dd>{showtimeText(currentDetail.detail.cancelledAt)}</dd>
                    </div>
                  )}
                  {currentDetail.detail.status === 'CANCELLED' && (
                    <div>
                      <dt>Hoàn tiền</dt>
                      <dd>
                        {currentDetail.detail.refund
                          ? `${formatVnd(currentDetail.detail.refund.amount)} (${refundStatusLabel(currentDetail.detail.refund.status)}, ${showtimeText(currentDetail.detail.refund.createdAt)})`
                          : 'Chưa có bản ghi hoàn tiền'}
                      </dd>
                    </div>
                  )}
                </dl>

                <div className="admin-ticket-qr-box">
                  <h3>Mã vé QR</h3>
                  {currentDetail.detail.status === 'VALID' ? (
                    <>
                      <QrCode
                        value={currentDetail.detail.qrCode}
                        label={`Mã QR vé ${currentDetail.detail.bookingCode} ghế ${currentDetail.detail.seatLabel}`}
                      />
                      <code className="admin-ticket-qr-token">{currentDetail.detail.qrCode}</code>
                    </>
                  ) : (
                    <p className="distributor-note">
                      Vé đã bị hủy nên mã QR không còn hiệu lực sử dụng.
                    </p>
                  )}
                </div>
              </div>
            )}
          </aside>
        </div>
      ) : null}
    </div>
  );
}

function TrashIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none">
      <path
        d="M4 6h12m-10.5 0 .7 10h7.6l.7-10M8 6V4h4v2m-3 3v4m2-4v4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
