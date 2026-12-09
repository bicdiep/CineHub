import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { ApiError } from '../../shared/api/http.js';
import { QrCode } from '../../shared/components/QrCode/QrCode.js';
import { formatShowtime, formatVnd, roomLabel, seatTypeLabel } from '../../shared/utils/format.js';
import { useAuth } from '../auth/AuthContext.js';
import { fetchAdminTicketDetail, fetchAdminTickets } from './adminSalesApi.js';
import type {
  AdminTicketDetail,
  AdminTicketsPage as AdminTicketsPageData,
  TicketAuditStatus,
} from './adminSalesApi.js';

const showtimeText = (iso: string) => formatShowtime(iso).replace(' · ', ' ');

function TicketStatusBadge({ status }: { status: TicketAuditStatus }) {
  if (status === 'VALID') {
    return <span className="status-badge is-approved">✓ Hợp lệ</span>;
  }
  return <span className="status-badge is-rejected">✕ Đã hủy</span>;
}

type ListResult = { key: string } & ({ data: AdminTicketsPageData } | { error: string });
type DetailResult = { ticketId: string } & ({ detail: AdminTicketDetail } | { error: string });

/** UC25 Admin Sold Tickets Audit: 20/page, keyword search & filters, read-only detail (never cancellation). */
export function AdminTicketsPage() {
  const { clearSession } = useAuth();
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<'' | TicketAuditStatus>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [listResult, setListResult] = useState<ListResult | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailResult, setDetailResult] = useState<DetailResult | null>(null);

  const periodError =
    (from && !to) || (!from && to)
      ? 'Vui lòng chọn cả ngày bắt đầu và ngày kết thúc.'
      : from && to && from > to
        ? 'Ngày bắt đầu phải trước hoặc trùng ngày kết thúc. Vui lòng chọn lại.'
        : '';

  const requestKey = [keyword, status, from, to, page, attempt].join('|');

  useEffect(() => {
    if (periodError) return;
    let active = true;
    fetchAdminTickets({ keyword, status, from, to, page })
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
          error:
            error instanceof ApiError
              ? error.message
              : 'Không thể tải danh sách vé đã bán. Vui lòng thử lại.',
        });
      });
    return () => {
      active = false;
    };
  }, [periodError, requestKey, keyword, status, from, to, page, clearSession]);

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
          error:
            error instanceof ApiError
              ? error.message
              : 'Không thể tải chi tiết vé. Vui lòng thử lại.',
        });
      });
    return () => {
      active = false;
    };
  }, [selectedId, clearSession]);

  const currentList = listResult?.key === requestKey ? listResult : null;
  const pageData = currentList && 'data' in currentList ? currentList.data : null;
  const lastCounts =
    listResult && 'data' in listResult ? listResult.data.counts : { VALID: 0, CANCELLED: 0 };
  const totalPages = pageData ? Math.max(1, Math.ceil(pageData.totalItems / pageData.size)) : 1;
  const currentDetail = detailResult?.ticketId === selectedId ? detailResult : null;

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setKeyword(keywordInput.trim());
  }

  function resetFilters() {
    setKeywordInput('');
    setKeyword('');
    setStatus('');
    setFrom('');
    setTo('');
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

      <section className="revenue-panel admin-tickets-filters" aria-label="Tìm kiếm và lọc vé">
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
            {(keyword || status || from || to) && (
              <button type="button" className="btn btn-outline" onClick={resetFilters}>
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

          <div className="admin-tickets-dates">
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
        </div>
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
          <div className="admin-list-col">
            <ul className="admin-list" aria-label="Danh sách vé đã bán">
              {pageData.items.map((item) => {
                const selected = item.ticketId === selectedId;
                return (
                  <li key={item.ticketId}>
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
                        <div className="admin-ticket-customer">
                          {item.customerName} ({item.customerEmail})
                        </div>
                      </div>
                      <div className="admin-ticket-price">{formatVnd(item.unitPrice)}</div>
                    </button>
                  </li>
                );
              })}
            </ul>

            <nav className="admin-pagination" aria-label="Phân trang danh sách vé">
              <button
                type="button"
                className="btn btn-outline"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Trang trước
              </button>
              <span className="admin-pagination-info">
                Trang {pageData.page} / {totalPages} ({pageData.totalItems} vé)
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
          </div>

          <aside className="revenue-panel admin-detail-card" aria-label="Chi tiết vé đã bán">
            {!selectedId ? (
              <p className="distributor-note">Chọn một vé ở danh sách bên trái để xem chi tiết.</p>
            ) : !currentDetail ? (
              <p className="distributor-note" role="status">
                Đang tải chi tiết vé…
              </p>
            ) : 'error' in currentDetail ? (
              <div className="distributor-error-box" role="alert">
                {currentDetail.error}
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
                      {showtimeText(currentDetail.detail.paidAt)} (
                      {currentDetail.detail.paymentMethod ?? 'SIMULATED'})
                    </dd>
                  </div>
                  {currentDetail.detail.cancelledAt && (
                    <div>
                      <dt>Thời điểm hủy</dt>
                      <dd>{showtimeText(currentDetail.detail.cancelledAt)}</dd>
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
