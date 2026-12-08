import { useEffect, useRef, useState } from 'react';
import { navigate, useLocation } from '../../app/router.js';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../../shared/api/http.js';
import { Button } from '../../shared/components/Button/Button.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { FilterChip } from '../../shared/components/Chip/FilterChip.js';
import { formatDuration, roomLabel } from '../../shared/utils/format.js';
import {
  ADMIN_PAGE_SIZE,
  SHOWTIME_REQUEST_ALREADY_REVIEWED_MESSAGE,
  buildAdminScheduleUrl,
  extractShowtimeRequestErrorMessage,
  fetchAdminShowtimeRequestDetail,
  fetchAdminShowtimeRequests,
  formatAdminDateTimeVi,
  formatDateRangeVi,
  formatOccupiedSlotInterval,
  getShowtimeRequestBlockReason,
  getShowtimeRequestWarningPill,
  isSafePosterUrl,
  isSessionExpiredError,
  reviewShowtimeRequest,
} from './adminApi.js';
import type {
  AdminShowtimeRequestDetail,
  AdminShowtimeRequestItem,
  AdminToastMessage,
  LinkedShowtimeItem,
  MovieAllStatus,
  RoomAvailabilityView,
  ShowtimeRequestReviewAction,
  ShowtimeRequestStatus,
  ShowtimeRequestStatusCounts,
} from './adminApi.js';
import { ReviewDecisionActions } from './ReviewDecisionActions.js';

const STATUS_OPTIONS: {
  value: ShowtimeRequestStatus;
  label: string;
  emptyText: string;
}[] = [
  {
    value: 'PENDING',
    label: 'Chờ duyệt',
    emptyText: 'Không có yêu cầu suất chiếu nào đang chờ duyệt.',
  },
  {
    value: 'ACCEPTED',
    label: 'Đã chấp nhận',
    emptyText: 'Chưa có yêu cầu suất chiếu nào đang chờ lập lịch.',
  },
  {
    value: 'SCHEDULED',
    label: 'Đã lập lịch',
    emptyText: 'Chưa có yêu cầu suất chiếu nào đã được lập lịch.',
  },
  {
    value: 'REJECTED',
    label: 'Từ chối',
    emptyText: 'Chưa có yêu cầu suất chiếu nào bị từ chối.',
  },
];

const BADGE_CONFIG: Record<
  ShowtimeRequestStatus,
  { icon: string; text: string; className: string }
> = {
  PENDING: { icon: '⏳', text: 'Chờ duyệt', className: 'admin-badge admin-badge-pending' },
  ACCEPTED: { icon: '✓', text: 'Đã chấp nhận', className: 'admin-badge admin-badge-approved' },
  SCHEDULED: { icon: '✓', text: 'Đã lập lịch', className: 'admin-badge admin-badge-scheduled' },
  REJECTED: { icon: '✕', text: 'Từ chối', className: 'admin-badge admin-badge-rejected' },
};

const MOVIE_STATUS_LABELS: Record<MovieAllStatus, string> = {
  DRAFT: 'Bản nháp',
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Từ chối',
};

const EMPTY_COUNTS: ShowtimeRequestStatusCounts = {
  PENDING: 0,
  ACCEPTED: 0,
  SCHEDULED: 0,
  REJECTED: 0,
};

type LoadState = 'loading' | 'ready' | 'error';

interface DetailState {
  requestId: string | null;
  tick: number;
  data: AdminShowtimeRequestDetail | null;
  error: string;
}

const INITIAL_DETAIL_STATE: DetailState = {
  requestId: null,
  tick: -1,
  data: null,
  error: '',
};

interface RoomAvailabilityListProps {
  rooms: RoomAvailabilityView[];
  cleaningMinutesDefault: number;
  dateFrom: string;
  dateTo: string;
}

export function RoomAvailabilityList({
  rooms,
  cleaningMinutesDefault,
  dateFrom,
  dateTo,
}: RoomAvailabilityListProps) {
  return (
    <div className="admin-availability-section">
      <div className="admin-availability-head">
        <h4 className="admin-synopsis-title">
          Tình trạng phòng chiếu trong giai đoạn {formatDateRangeVi(dateFrom, dateTo)}
        </h4>
        <p className="admin-item-meta">
          Thời gian dọn phòng mặc định: {cleaningMinutesDefault} phút.
        </p>
      </div>

      {rooms.length === 0 ? (
        <div className="notice notice-warning" role="status">
          <p>
            <span aria-hidden="true">(!) </span>Hiện chưa có phòng chiếu nào đang hoạt động.
          </p>
        </div>
      ) : (
        <ul className="admin-room-availability-list" aria-label="Tình trạng phòng chiếu">
          {rooms.map((room) => (
            <li key={room.roomId} className="admin-room-card">
              <div className="admin-room-head">
                <div className="admin-room-title-group">
                  <span className="admin-room-name">{roomLabel(room.roomName)}</span>
                  <span className="tag">{room.screenType}</span>
                </div>
                <span className="admin-item-meta">
                  {room.totalSlotsInRange === 0 ? 'Trống' : `${room.totalSlotsInRange} suất đã xếp`}
                </span>
              </div>

              {room.slots.length === 0 ? (
                <p className="admin-room-free">
                  <span aria-hidden="true">✓ </span>Trống trong giai đoạn này
                </p>
              ) : (
                <>
                  {room.truncated && (
                    <p className="notice notice-warning admin-truncation-note" role="status">
                      <span aria-hidden="true">(!) </span>Hiển thị {room.slots.length} /{' '}
                      {room.totalSlotsInRange} suất chiếu trong giai đoạn này.
                    </p>
                  )}
                  <ul
                    className="admin-slot-list"
                    aria-label={`Lịch bận của ${roomLabel(room.roomName)}`}
                  >
                    {room.slots.map((slot) => (
                      <li key={slot.showtimeId} className="admin-slot-item">
                        {formatOccupiedSlotInterval(slot)} — {slot.movieTitle}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function LinkedShowtimesList({ showtimes }: { showtimes: LinkedShowtimeItem[] }) {
  if (showtimes.length === 0) return null;
  return (
    <div className="admin-availability-section">
      <h4 className="admin-synopsis-title">Suất chiếu đã lập lịch ({showtimes.length})</h4>
      <ul className="admin-slot-list" aria-label="Danh sách suất chiếu đã lập lịch">
        {showtimes.map((st) => (
          <li key={st.id} className="admin-slot-item admin-linked-showtime-item">
            <span>
              {roomLabel(st.roomName)} ({st.screenType}) —{' '}
              {formatOccupiedSlotInterval({
                startTime: st.startTime,
                occupiedUntil: st.endTime,
                cleaningMinutes: st.cleaningMinutes,
              })}
            </span>
            <span
              className={
                st.status === 'SCHEDULED'
                  ? 'admin-badge admin-badge-scheduled'
                  : 'admin-badge admin-badge-rejected'
              }
            >
              <span aria-hidden="true">{st.status === 'SCHEDULED' ? '✓' : '✕'}</span>
              <span>{st.status === 'SCHEDULED' ? 'Đang xếp lịch' : 'Đã hủy'}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Props {
  onToast: (toast: AdminToastMessage) => void;
}

export function ShowtimeRequestsPanel({ onToast }: Props) {
  const { clearSession } = useAuth();
  const { path, search } = useLocation();
  const [status, setStatus] = useState<ShowtimeRequestStatus>('PENDING');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [items, setItems] = useState<AdminShowtimeRequestItem[]>([]);
  const [counts, setCounts] = useState<ShowtimeRequestStatusCounts>(EMPTY_COUNTS);
  const [totalItems, setTotalItems] = useState(0);
  const [pageSize, setPageSize] = useState(ADMIN_PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [detailTick, setDetailTick] = useState(0);
  const [detailState, setDetailState] = useState<DetailState>(INITIAL_DETAIL_STATE);

  const [rejectMode, setRejectMode] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [submittingAction, setSubmittingAction] = useState<ShowtimeRequestReviewAction | null>(
    null,
  );
  const [acceptedBanner, setAcceptedBanner] = useState<AdminShowtimeRequestItem | null>(null);
  const detailCardRef = useRef<HTMLElement | null>(null);

  const nextLoginPath = `${path}${search}`;

  useEffect(() => {
    let active = true;
    fetchAdminShowtimeRequests(status, page, ADMIN_PAGE_SIZE)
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
          prev && res.items.some((req) => req.id === prev) ? prev : (res.items[0]?.id ?? null),
        );
        setLoadState('ready');
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(error)) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent(nextLoginPath)}`, true);
          return;
        }
        const msg = extractShowtimeRequestErrorMessage(
          error,
          'Không thể tải danh sách yêu cầu suất chiếu.',
        );
        setErrorMessage(msg);
        setLoadState('error');
      });
    return () => {
      active = false;
    };
  }, [status, page, reloadTick, clearSession, nextLoginPath]);

  const selected = items.find((item) => item.id === selectedId) ?? null;
  const activeRequestId = selected?.id ?? null;

  useEffect(() => {
    if (loadState !== 'ready' || !activeRequestId) return;
    let active = true;
    fetchAdminShowtimeRequestDetail(activeRequestId)
      .then((data) => {
        if (!active) return;
        setDetailState({ requestId: activeRequestId, tick: detailTick, data, error: '' });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(error)) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent(nextLoginPath)}`, true);
          return;
        }
        const msg = extractShowtimeRequestErrorMessage(
          error,
          'Không thể tải tình trạng phòng chiếu cho yêu cầu này.',
        );
        setDetailState({ requestId: activeRequestId, tick: detailTick, data: null, error: msg });
      });
    return () => {
      active = false;
    };
  }, [loadState, activeRequestId, detailTick, clearSession, nextLoginPath]);

  const isDetailLoading =
    loadState === 'ready' &&
    activeRequestId !== null &&
    (detailState.requestId !== activeRequestId || detailState.tick !== detailTick);
  const detail =
    !isDetailLoading && detailState.requestId === activeRequestId ? detailState.data : null;
  const detailError =
    !isDetailLoading && detailState.requestId === activeRequestId ? detailState.error : '';

  const view = detail ?? selected;
  const activeMeta = STATUS_OPTIONS.find((opt) => opt.value === status) ?? STATUS_OPTIONS[0]!;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  function resetRejectForm() {
    setRejectMode(false);
    setReason('');
    setReasonError('');
  }

  function triggerReload(targetPage = page) {
    setLoadState('loading');
    setErrorMessage('');
    setDetailTick((n) => n + 1);
    if (targetPage !== page) {
      setPage(targetPage);
    } else {
      setReloadTick((n) => n + 1);
    }
  }

  function handleSelectStatus(nextStatus: ShowtimeRequestStatus) {
    if (nextStatus === status) return;
    setLoadState('loading');
    setErrorMessage('');
    setStatus(nextStatus);
    setPage(1);
    setSelectedId(null);
    setDetailTick((n) => n + 1);
    setAcceptedBanner(null);
    resetRejectForm();
  }

  function handleSelectItem(requestId: string) {
    setSelectedId(requestId);
    resetRejectForm();
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      requestAnimationFrame(() => {
        detailCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  async function submitDecision(action: ShowtimeRequestReviewAction) {
    if (!view || submittingAction !== null) return;
    const trimmedReason = reason.trim();
    if (action === 'REJECT' && !trimmedReason) {
      setReasonError('Vui lòng nhập lý do từ chối.');
      return;
    }

    setSubmittingAction(action);
    setReasonError('');
    setAcceptedBanner(null);
    try {
      const updated = await reviewShowtimeRequest(
        view.id,
        action === 'ACCEPT' ? { action: 'ACCEPT' } : { action: 'REJECT', reason: trimmedReason },
      );
      resetRejectForm();
      if (action === 'ACCEPT') {
        setAcceptedBanner(updated);
        onToast({
          variant: 'success',
          message: 'Đã chấp nhận yêu cầu suất chiếu và gửi thông báo tới Nhà phát hành.',
        });
      } else {
        onToast({
          variant: 'success',
          message: 'Đã từ chối yêu cầu suất chiếu và gửi lý do tới Nhà phát hành.',
        });
      }
      triggerReload(items.length === 1 && page > 1 ? page - 1 : page);
    } catch (error: unknown) {
      if (isSessionExpiredError(error)) {
        clearSession();
        navigate(`/login?next=${encodeURIComponent(nextLoginPath)}`, true);
        return;
      }
      if (error instanceof ApiError && error.status === 409 && error.code === 'ALREADY_REVIEWED') {
        resetRejectForm();
        onToast({ variant: 'warning', message: SHOWTIME_REQUEST_ALREADY_REVIEWED_MESSAGE });
        triggerReload(page);
        return;
      }
      if (error instanceof ApiError && error.code === 'REJECTION_REASON_MANDATORY') {
        setReasonError('Vui lòng nhập lý do từ chối.');
        return;
      }
      if (
        error instanceof ApiError &&
        (error.code === 'MOVIE_NOT_APPROVED' || error.status === 422)
      ) {
        resetRejectForm();
        onToast({
          variant: 'error',
          message:
            'Phim không còn ở trạng thái Đã duyệt nên không thể chấp nhận yêu cầu này. Danh sách đã được làm mới.',
        });
        triggerReload(page);
        return;
      }
      if (error instanceof ApiError && error.code === 'DISTRIBUTOR_NOT_ACTIVE') {
        resetRejectForm();
        onToast({
          variant: 'error',
          message:
            'Nhà phát hành của phim này hiện không ở trạng thái hoạt động. Danh sách đã được làm mới.',
        });
        triggerReload(page);
        return;
      }
      if (
        error instanceof ApiError &&
        (error.code === 'SHOWTIME_REQUEST_NOT_FOUND' || error.status === 404)
      ) {
        resetRejectForm();
        onToast({
          variant: 'warning',
          message: 'Yêu cầu suất chiếu không còn tồn tại. Danh sách đã được làm mới.',
        });
        triggerReload(page);
        return;
      }
      onToast({
        variant: 'error',
        message: extractShowtimeRequestErrorMessage(
          error,
          'Không thể xử lý yêu cầu suất chiếu. Vui lòng thử lại.',
        ),
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  const blockReason =
    view && (view.status === 'PENDING' || view.status === 'ACCEPTED')
      ? getShowtimeRequestBlockReason(view, view.status === 'PENDING' ? 'REVIEW' : 'SCHEDULE')
      : null;

  return (
    <section className="admin-panel" aria-labelledby="uc19-heading">
      <div className="admin-toolbar">
        <h2 id="uc19-heading" className="section-title">
          Danh sách yêu cầu suất chiếu
        </h2>
      </div>

      <div className="chip-row" role="group" aria-label="Lọc trạng thái yêu cầu suất chiếu">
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

      {acceptedBanner && (
        <div className="notice notice-success admin-handoff-banner" role="status">
          <div className="admin-handoff-banner-body">
            <strong>
              <span aria-hidden="true">✓ </span>Đã chấp nhận yêu cầu suất chiếu
            </strong>
            <p>
              Phim <strong>{acceptedBanner.movieTitle}</strong> (
              {formatDateRangeVi(acceptedBanner.dateFrom, acceptedBanner.dateTo)},{' '}
              {acceptedBanner.screeningsPerDay} suất/ngày) đã chuyển sang trạng thái Đã chấp nhận.
              Bạn có muốn chuyển sang lập lịch suất chiếu ngay bây giờ không?
            </p>
          </div>
          <div className="admin-actions">
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                const targetId = acceptedBanner.id;
                setAcceptedBanner(null);
                navigate(buildAdminScheduleUrl(targetId));
              }}
            >
              Lập lịch ngay
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setAcceptedBanner(null);
                onToast({
                  variant: 'info',
                  message: 'Yêu cầu vẫn ở trạng thái Đã chấp nhận trong danh sách chờ lập lịch.',
                });
              }}
            >
              Lập lịch sau
            </Button>
          </div>
        </div>
      )}

      {loadState === 'loading' && (
        <p className="center-note" role="status">
          Đang tải yêu cầu suất chiếu…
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
            <ul className="admin-list" aria-label="Yêu cầu suất chiếu">
              {items.map((item) => {
                const badge = BADGE_CONFIG[item.status];
                const warningPill = getShowtimeRequestWarningPill(item);
                const isSelected = item.id === selected?.id;
                const timesPreview =
                  item.preferredTimes.length > 0
                    ? `${item.preferredTimes.slice(0, 3).join(', ')}${
                        item.preferredTimes.length > 3
                          ? ` (+${item.preferredTimes.length - 3})`
                          : ''
                      }`
                    : 'Linh hoạt';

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
                          key={`${item.id}:${item.moviePosterUrl ?? ''}`}
                          src={isSafePosterUrl(item.moviePosterUrl) ? item.moviePosterUrl : null}
                          title={item.movieTitle}
                          className="admin-movie-thumb"
                        />
                        <div className="admin-list-text">
                          <p className="admin-item-title">{item.movieTitle}</p>
                          <p className="admin-item-meta">NPH: {item.distributorName}</p>
                          <p className="admin-item-meta">
                            {item.screeningsPerDay} suất/ngày,{' '}
                            {formatDateRangeVi(item.dateFrom, item.dateTo)}
                          </p>
                          <p className="admin-item-meta">Khung giờ: {timesPreview}</p>
                        </div>
                      </div>
                      <div className="admin-item-badges">
                        <span className={badge.className}>
                          <span aria-hidden="true">{badge.icon}</span>
                          <span>{badge.text}</span>
                        </span>
                        {warningPill && (
                          <span className="admin-badge admin-badge-rejected">
                            <span aria-hidden="true">(!)</span>
                            <span>{warningPill}</span>
                          </span>
                        )}
                      </div>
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
                  onClick={() => {
                    resetRejectForm();
                    triggerReload(Math.max(1, page - 1));
                  }}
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
                  onClick={() => {
                    resetRejectForm();
                    triggerReload(page + 1);
                  }}
                >
                  Trang sau
                </Button>
              </div>
            )}
          </div>

          {view && (
            <section
              ref={detailCardRef}
              className="admin-detail-card"
              aria-label="Chi tiết yêu cầu suất chiếu"
            >
              <div className="admin-detail-head">
                <h3 className="admin-detail-title">{view.movieTitle}</h3>
                <span className={BADGE_CONFIG[view.status].className}>
                  <span aria-hidden="true">{BADGE_CONFIG[view.status].icon}</span>
                  <span>{BADGE_CONFIG[view.status].text}</span>
                </span>
              </div>

              {blockReason && (
                <div className="notice notice-error" role="alert">
                  <strong>
                    <span aria-hidden="true">(!) </span>Không đủ điều kiện chấp nhận / lập lịch
                  </strong>
                  <p>{blockReason}</p>
                </div>
              )}

              <div className="admin-movie-hero">
                <MoviePoster
                  key={`${view.id}:${view.moviePosterUrl ?? ''}`}
                  src={isSafePosterUrl(view.moviePosterUrl) ? view.moviePosterUrl : null}
                  title={view.movieTitle}
                  className="admin-detail-poster"
                />
                <div className="admin-movie-summary">
                  <p className="admin-item-meta">Nhà phát hành: {view.distributorName}</p>
                  <p className="admin-item-meta">Email NPH: {view.distributorEmail}</p>
                  <p className="admin-item-meta">
                    Thời lượng phim: {formatDuration(view.movieDurationMin)}
                  </p>
                  <p className="admin-item-meta">
                    Trạng thái phim: {MOVIE_STATUS_LABELS[view.movieStatus] ?? view.movieStatus}
                  </p>
                  <p className="admin-item-meta">
                    Trạng thái NPH: {view.distributorActive ? 'Đang hoạt động' : 'Không hoạt động'}
                  </p>
                  <p className="admin-item-meta">
                    Gửi lúc: {formatAdminDateTimeVi(view.createdAt)}
                  </p>
                </div>
              </div>

              <dl className="admin-meta-grid">
                <div className="admin-meta-row">
                  <dt>Khoảng ngày mong muốn</dt>
                  <dd>{formatDateRangeVi(view.dateFrom, view.dateTo)}</dd>
                </div>
                <div className="admin-meta-row">
                  <dt>Số suất chiếu / ngày</dt>
                  <dd>{view.screeningsPerDay} suất/ngày</dd>
                </div>
                <div className="admin-meta-row">
                  <dt>Khung giờ mong muốn</dt>
                  <dd>
                    {view.preferredTimes.length > 0 ? (
                      <ul
                        className="tag-list admin-tag-list-inline"
                        aria-label="Khung giờ mong muốn"
                      >
                        {view.preferredTimes.map((slot, idx) => (
                          <li key={`${slot}-${idx}`} className="tag">
                            {slot}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      'Linh hoạt (không chỉ định)'
                    )}
                  </dd>
                </div>
                <div className="admin-meta-row">
                  <dt>Số suất đã lập lịch</dt>
                  <dd>{view.scheduledShowtimeCount} suất</dd>
                </div>
                {view.status !== 'PENDING' && (
                  <>
                    <div className="admin-meta-row">
                      <dt>Người xử lý</dt>
                      <dd>
                        {view.reviewedByName ??
                          (view.reviewedBy ? `Quản trị #${view.reviewedBy}` : '—')}
                      </dd>
                    </div>
                    <div className="admin-meta-row">
                      <dt>Thời gian xử lý</dt>
                      <dd>{view.reviewedAt ? formatAdminDateTimeVi(view.reviewedAt) : '—'}</dd>
                    </div>
                  </>
                )}
              </dl>

              <div className="admin-synopsis-block">
                <h4 className="admin-synopsis-title">Ghi chú từ Nhà phát hành</h4>
                <p className="admin-synopsis-text">
                  {view.notes?.trim() ? view.notes : 'Không có ghi chú.'}
                </p>
              </div>

              {view.status === 'REJECTED' && view.rejectionReason && (
                <div className="notice notice-error" role="status">
                  <strong>
                    <span aria-hidden="true">(!) </span>Lý do từ chối
                  </strong>
                  <p>{view.rejectionReason}</p>
                </div>
              )}

              {isDetailLoading && (
                <p className="admin-item-meta" role="status">
                  Đang tải tình trạng phòng chiếu…
                </p>
              )}

              {!isDetailLoading && detailError && (
                <div className="notice notice-error" role="alert">
                  <strong>
                    <span aria-hidden="true">(!) </span>Không thể tải tình trạng phòng chiếu
                  </strong>
                  <p>{detailError}</p>
                  <div className="admin-actions">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setDetailTick((n) => n + 1)}
                    >
                      Thử lại
                    </Button>
                  </div>
                </div>
              )}

              {detail && (
                <>
                  <RoomAvailabilityList
                    rooms={detail.roomAvailability}
                    cleaningMinutesDefault={detail.cleaningMinutesDefault}
                    dateFrom={detail.dateFrom}
                    dateTo={detail.dateTo}
                  />
                  <LinkedShowtimesList showtimes={detail.scheduledShowtimes} />
                </>
              )}

              {view.status === 'PENDING' && (
                <ReviewDecisionActions
                  submittingAction={submittingAction}
                  rejectMode={rejectMode}
                  reason={reason}
                  reasonError={reasonError}
                  approveLabel="Chấp nhận"
                  approveDisabled={blockReason !== null}
                  rejectPlaceholder="Nhập lý do từ chối yêu cầu suất chiếu để gửi thông báo…"
                  onOpenReject={() => {
                    setRejectMode(true);
                    setReasonError('');
                  }}
                  onCancelReject={resetRejectForm}
                  onReasonChange={(value) => {
                    setReason(value);
                    if (reasonError && value.trim()) setReasonError('');
                  }}
                  onApprove={() => void submitDecision('ACCEPT')}
                  onSubmitReject={() => void submitDecision('REJECT')}
                />
              )}

              {view.status === 'ACCEPTED' && (
                <div className="admin-actions">
                  <Button
                    type="button"
                    variant="primary"
                    disabled={blockReason !== null}
                    onClick={() => {
                      setAcceptedBanner(null);
                      navigate(buildAdminScheduleUrl(view.id));
                    }}
                  >
                    Lập lịch ngay
                  </Button>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </section>
  );
}
