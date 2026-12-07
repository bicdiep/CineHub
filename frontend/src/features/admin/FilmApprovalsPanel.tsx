import { useEffect, useRef, useState } from 'react';
import { navigate } from '../../app/router.js';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../../shared/api/http.js';
import { Button } from '../../shared/components/Button/Button.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { FilterChip } from '../../shared/components/Chip/FilterChip.js';
import { formatDuration, formatShowtime } from '../../shared/utils/format.js';
import {
  ADMIN_PAGE_SIZE,
  ALREADY_REVIEWED_MESSAGE,
  extractAdminErrorMessage,
  fetchAdminMovies,
  formatIsoDateVi,
  isSafeHttpUrl,
  isSafePosterUrl,
  isSessionExpiredError,
  reviewMovie,
} from './adminApi.js';
import type {
  AdminMovieItem,
  AdminToastMessage,
  FilmApprovalStatus,
  MovieStatusCounts,
  ReviewAction,
} from './adminApi.js';
import { ReviewDecisionActions } from './ReviewDecisionActions.js';

const STATUS_OPTIONS: {
  value: FilmApprovalStatus;
  label: string;
  emptyText: string;
}[] = [
  { value: 'PENDING', label: 'Chờ duyệt', emptyText: 'Không có hồ sơ phim nào đang chờ duyệt.' },
  { value: 'APPROVED', label: 'Đã duyệt', emptyText: 'Chưa có hồ sơ phim nào được phê duyệt.' },
  { value: 'REJECTED', label: 'Từ chối', emptyText: 'Chưa có hồ sơ phim nào bị từ chối.' },
];

const BADGE_CONFIG: Record<FilmApprovalStatus, { icon: string; text: string; className: string }> =
  {
    PENDING: { icon: '⏳', text: 'Chờ duyệt', className: 'admin-badge admin-badge-pending' },
    APPROVED: { icon: '✓', text: 'Đã duyệt', className: 'admin-badge admin-badge-approved' },
    REJECTED: { icon: '✕', text: 'Từ chối', className: 'admin-badge admin-badge-rejected' },
  };

const EMPTY_COUNTS: MovieStatusCounts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };

type LoadState = 'loading' | 'ready' | 'error';

interface Props {
  onToast: (toast: AdminToastMessage) => void;
}

export function FilmApprovalsPanel({ onToast }: Props) {
  const { clearSession } = useAuth();
  const [status, setStatus] = useState<FilmApprovalStatus>('PENDING');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [items, setItems] = useState<AdminMovieItem[]>([]);
  const [counts, setCounts] = useState<MovieStatusCounts>(EMPTY_COUNTS);
  const [totalItems, setTotalItems] = useState(0);
  const [pageSize, setPageSize] = useState(ADMIN_PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [rejectMode, setRejectMode] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [submittingAction, setSubmittingAction] = useState<ReviewAction | null>(null);
  const detailCardRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchAdminMovies(status, page, ADMIN_PAGE_SIZE)
      .then((res) => {
        if (!active) return;
        const resolvedSize = res.size || ADMIN_PAGE_SIZE;
        const maxPage = Math.max(1, Math.ceil(res.totalItems / resolvedSize));
        if (res.items.length === 0 && res.totalItems > 0 && page > maxPage) {
          setCounts(res.counts);
          setTotalItems(res.totalItems);
          setPageSize(resolvedSize);
          setPage(maxPage);
          return;
        }
        setItems(res.items);
        setCounts(res.counts);
        setTotalItems(res.totalItems);
        setPageSize(resolvedSize);
        setErrorMessage('');
        setSelectedId((prev) =>
          prev && res.items.some((m) => m.id === prev) ? prev : (res.items[0]?.id ?? null),
        );
        setLoadState('ready');
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(error)) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`, true);
          return;
        }
        const msg = extractAdminErrorMessage(error, 'Không thể tải danh sách hồ sơ phim.');
        setErrorMessage(msg);
        setLoadState('error');
      });
    return () => {
      active = false;
    };
  }, [status, page, reloadTick, clearSession]);

  function resetRejectForm() {
    setRejectMode(false);
    setReason('');
    setReasonError('');
  }

  function triggerReload(targetPage = page) {
    setLoadState('loading');
    setErrorMessage('');
    if (targetPage !== page) {
      setPage(targetPage);
    } else {
      setReloadTick((n) => n + 1);
    }
  }

  function handleSelectStatus(nextStatus: FilmApprovalStatus) {
    if (nextStatus === status) return;
    setLoadState('loading');
    setErrorMessage('');
    setStatus(nextStatus);
    setPage(1);
    setSelectedId(null);
    resetRejectForm();
  }

  function handleSelectItem(movieId: string) {
    setSelectedId(movieId);
    resetRejectForm();
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      requestAnimationFrame(() => {
        detailCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  const selected = items.find((item) => item.id === selectedId) ?? null;
  const activeMeta = STATUS_OPTIONS.find((opt) => opt.value === status) ?? STATUS_OPTIONS[0]!;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  async function submitDecision(action: ReviewAction) {
    if (!selected || submittingAction !== null) return;
    const trimmedReason = reason.trim();
    if (action === 'REJECT' && !trimmedReason) {
      setReasonError('Vui lòng nhập lý do từ chối.');
      return;
    }

    setSubmittingAction(action);
    setReasonError('');
    try {
      await reviewMovie(
        selected.id,
        action === 'APPROVE' ? { action: 'APPROVE' } : { action: 'REJECT', reason: trimmedReason },
      );
      resetRejectForm();
      onToast({
        variant: 'success',
        message:
          action === 'APPROVE'
            ? 'Đã phê duyệt phim và xuất bản lên danh mục công khai.'
            : 'Đã từ chối hồ sơ phim.',
      });
      triggerReload(items.length === 1 && page > 1 ? page - 1 : page);
    } catch (error: unknown) {
      if (isSessionExpiredError(error)) {
        clearSession();
        navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`, true);
        return;
      }
      if (error instanceof ApiError && error.status === 409 && error.code === 'ALREADY_REVIEWED') {
        resetRejectForm();
        onToast({ variant: 'warning', message: ALREADY_REVIEWED_MESSAGE });
        triggerReload(page);
        return;
      }
      if (error instanceof ApiError && error.code === 'REJECTION_REASON_MANDATORY') {
        setReasonError('Vui lòng nhập lý do từ chối.');
        return;
      }
      if (error instanceof ApiError && error.code === 'DISTRIBUTOR_NOT_ACTIVE') {
        resetRejectForm();
        onToast({
          variant: 'error',
          message: 'Nhà phát hành của phim này chưa được kích hoạt. Danh sách đã được làm mới.',
        });
        triggerReload(page);
        return;
      }
      onToast({
        variant: 'error',
        message: extractAdminErrorMessage(error, 'Không thể xử lý hồ sơ phim. Vui lòng thử lại.'),
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  return (
    <section className="admin-panel" aria-labelledby="uc16-heading">
      <div className="admin-toolbar">
        <h2 id="uc16-heading" className="section-title">
          Danh sách hồ sơ phim gửi duyệt
        </h2>
      </div>

      <div className="chip-row" role="group" aria-label="Lọc trạng thái hồ sơ phim">
        {STATUS_OPTIONS.map((opt) => (
          <FilterChip
            key={opt.value}
            active={status === opt.value}
            disabled={submittingAction !== null}
            onClick={() => handleSelectStatus(opt.value)}
          >
            {opt.label} ({counts[opt.value]})
          </FilterChip>
        ))}
      </div>

      {loadState === 'loading' && (
        <p className="center-note" role="status">
          Đang tải hồ sơ phim…
        </p>
      )}

      {loadState === 'error' && (
        <div className="notice notice-error" role="alert">
          <strong>
            <span aria-hidden="true">(!) </span>Lỗi tải dữ liệu
          </strong>
          <p>{errorMessage}</p>
          <div className="admin-actions">
            <Button type="button" variant="outline" onClick={() => triggerReload(page)}>
              Thử lại
            </Button>
          </div>
        </div>
      )}

      {loadState === 'ready' && items.length === 0 && (
        <div className="empty-state" role="status">
          <p>{activeMeta.emptyText}</p>
        </div>
      )}

      {loadState === 'ready' && items.length > 0 && (
        <div className="admin-split">
          <div className="admin-list-col">
            <ul className="admin-list" aria-label="Hồ sơ phim">
              {items.map((item) => {
                const badge = BADGE_CONFIG[item.status];
                const isSelected = item.id === selected?.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`admin-list-item${isSelected ? ' is-selected' : ''}`}
                      aria-pressed={isSelected}
                      disabled={submittingAction !== null}
                      onClick={() => handleSelectItem(item.id)}
                    >
                      <div className="admin-list-main">
                        <MoviePoster
                          key={`${item.id}:${item.posterUrl ?? ''}`}
                          src={isSafePosterUrl(item.posterUrl) ? item.posterUrl : null}
                          title={item.title}
                          className="admin-movie-thumb"
                        />
                        <div className="admin-list-text">
                          <p className="admin-item-title">{item.title}</p>
                          <p className="admin-item-meta">NPH: {item.distributorName}</p>
                          <p className="admin-item-meta">
                            Thời lượng: {formatDuration(item.durationMin)} · Gửi ngày:{' '}
                            {formatIsoDateVi(item.createdAt)}
                          </p>
                        </div>
                      </div>
                      <span className={badge.className}>
                        <span aria-hidden="true">{badge.icon}</span>
                        <span>{badge.text}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {totalPages > 1 && (
              <div className="admin-pagination">
                <Button
                  type="button"
                  variant="outline"
                  disabled={page <= 1 || submittingAction !== null}
                  onClick={() => triggerReload(Math.max(1, page - 1))}
                >
                  Trang trước
                </Button>
                <p className="admin-page-info">
                  Trang {page} / {totalPages}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={page >= totalPages || submittingAction !== null}
                  onClick={() => triggerReload(page + 1)}
                >
                  Trang sau
                </Button>
              </div>
            )}
          </div>

          {selected && (
            <section
              ref={detailCardRef}
              className="admin-detail-card"
              aria-label="Chi tiết hồ sơ phim"
            >
              <div className="admin-detail-head">
                <h3 className="admin-detail-title">{selected.title}</h3>
                <span className={BADGE_CONFIG[selected.status].className}>
                  <span aria-hidden="true">{BADGE_CONFIG[selected.status].icon}</span>
                  <span>{BADGE_CONFIG[selected.status].text}</span>
                </span>
              </div>

              <div className="admin-movie-hero">
                <MoviePoster
                  key={`${selected.id}:${selected.posterUrl ?? ''}`}
                  src={isSafePosterUrl(selected.posterUrl) ? selected.posterUrl : null}
                  title={selected.title}
                  className="admin-detail-poster"
                />
                <div className="admin-movie-summary">
                  <p className="admin-item-meta">Nhà phát hành: {selected.distributorName}</p>
                  <p className="admin-item-meta">
                    Thời lượng: {formatDuration(selected.durationMin)}
                  </p>
                  <p className="admin-item-meta">
                    Ngày gửi duyệt: {formatIsoDateVi(selected.createdAt)}
                  </p>
                  {selected.genres.length > 0 ? (
                    <ul className="tag-list" aria-label="Thể loại phim">
                      {selected.genres.map((genre) => (
                        <li key={genre} className="tag">
                          {genre}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="admin-item-meta">Thể loại: Chưa cập nhật</p>
                  )}
                  <div className="admin-trailer-row">
                    <span className="admin-item-meta">Liên kết trailer:</span>
                    {isSafeHttpUrl(selected.trailerUrl) ? (
                      <a
                        href={selected.trailerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-outline admin-trailer-btn"
                      >
                        Xem trailer
                      </a>
                    ) : (
                      <span className="admin-item-meta">Chưa có liên kết trailer hợp lệ</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="admin-synopsis-block">
                <h4 className="admin-synopsis-title">Nội dung tóm tắt</h4>
                <p className="admin-synopsis-text">{selected.synopsis}</p>
              </div>

              {selected.status !== 'PENDING' && (
                <dl className="admin-meta-grid">
                  <div className="admin-meta-row">
                    <dt>Người duyệt</dt>
                    <dd>
                      {selected.reviewedByName ??
                        (selected.reviewedBy ? `Quản trị #${selected.reviewedBy}` : '—')}
                    </dd>
                  </div>
                  <div className="admin-meta-row">
                    <dt>Thời gian duyệt</dt>
                    <dd>{selected.reviewedAt ? formatShowtime(selected.reviewedAt) : '—'}</dd>
                  </div>
                </dl>
              )}

              {selected.status === 'REJECTED' && selected.rejectionReason && (
                <div className="notice notice-error" role="status">
                  <strong>
                    <span aria-hidden="true">(!) </span>Lý do từ chối
                  </strong>
                  <p>{selected.rejectionReason}</p>
                </div>
              )}

              {selected.status === 'PENDING' && (
                <ReviewDecisionActions
                  submittingAction={submittingAction}
                  rejectMode={rejectMode}
                  reason={reason}
                  reasonError={reasonError}
                  onOpenReject={() => {
                    setRejectMode(true);
                    setReasonError('');
                  }}
                  onCancelReject={resetRejectForm}
                  onReasonChange={(value) => {
                    setReason(value);
                    if (reasonError && value.trim()) setReasonError('');
                  }}
                  onApprove={() => void submitDecision('APPROVE')}
                  onSubmitReject={() => void submitDecision('REJECT')}
                />
              )}
            </section>
          )}
        </div>
      )}
    </section>
  );
}
