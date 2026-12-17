import { DistributorNotifications } from '../distributor/DistributorNotifications.js';
import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { formatViDateTime } from '../../shared/utils/format.js';
import {
  extractDistributorErrorMessage,
  fetchOwnMovies,
  fetchOwnShowtimeRequests,
  isSessionExpiredError,
} from '../distributor/distributorApi.js';
import type {
  DistributorMovie,
  DistributorMovieStatus,
  ShowtimeRequestPage,
  ShowtimeRequestStatus,
  ShowtimeRequestStatusCounts,
} from '../distributor/distributorApi.js';
import { DistributorStatusNotice } from './StatusNotice.js';
import { useAuth } from './AuthContext.js';

type PortalView = 'MOVIES' | 'REQUESTS';
type StatusTab = 'ALL' | DistributorMovieStatus;
type ShowtimeTab = 'ALL' | ShowtimeRequestStatus;

const SHOWTIME_BADGE: Record<ShowtimeRequestStatus, { label: string; className: string }> = {
  PENDING: { label: 'Chờ duyệt', className: 'distributor-status-badge is-pending' },
  ACCEPTED: { label: 'Đã chấp nhận', className: 'distributor-status-badge is-approved' },
  SCHEDULED: { label: 'Đã xếp lịch', className: 'distributor-status-badge is-scheduled' },
  REJECTED: { label: 'Bị từ chối', className: 'distributor-status-badge is-rejected' },
};

const SHOWTIME_TAB_ORDER: { key: ShowtimeTab; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'PENDING', label: 'Chờ duyệt' },
  { key: 'ACCEPTED', label: 'Đã chấp nhận' },
  { key: 'SCHEDULED', label: 'Đã xếp lịch' },
  { key: 'REJECTED', label: 'Bị từ chối' },
];

function formatViDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

function formatSlotDateTime(isoTimestamp: string): { date: string; time: string } {
  const formatted = formatViDateTime(isoTimestamp);
  const [date, time] = formatted.split(' ');
  if (!date || !time) return { date: isoTimestamp.slice(0, 10), time: '' };
  return { date, time };
}

function ShowtimeStatusIcon({ status }: { status: ShowtimeRequestStatus }) {
  if (status === 'ACCEPTED') {
    return (
      <svg
        className="distributor-badge-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  if (status === 'SCHEDULED') {
    return (
      <svg
        className="distributor-badge-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4M8 2v4M3 10h18" />
      </svg>
    );
  }
  if (status === 'REJECTED') {
    return (
      <svg
        className="distributor-badge-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    );
  }
  return (
    <svg
      className="distributor-badge-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

const STATUS_BADGE: Record<DistributorMovieStatus, { label: string }> = {
  DRAFT: { label: 'Bản nháp' },
  PENDING: { label: 'Chờ duyệt' },
  APPROVED: { label: 'Đã duyệt' },
  REJECTED: { label: 'Bị từ chối' },
};

const TAB_ORDER: { key: StatusTab; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'REJECTED', label: 'Bị từ chối' },
  { key: 'DRAFT', label: 'Bản nháp' },
  { key: 'PENDING', label: 'Chờ duyệt' },
  { key: 'APPROVED', label: 'Đã duyệt' },
];

function StatusDot({ status }: { status: DistributorMovieStatus }) {
  if (status === 'APPROVED') {
    return (
      <svg
        className="distributor-badge-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  if (status === 'REJECTED') {
    return (
      <svg
        className="distributor-badge-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    );
  }
  if (status === 'PENDING') {
    return (
      <svg
        className="distributor-badge-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    );
  }
  return (
    <svg
      className="distributor-badge-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
    </svg>
  );
}

/** Distributor portal shell: enforces UC02 step 7 lock rule and exposes UC11 film submission. */
export function DistributorPortalPage() {
  const { session, clearSession } = useAuth();
  const status = session?.distributorStatus;
  const locked = status !== 'ACTIVE';
  const [movies, setMovies] = useState<DistributorMovie[] | null>(null);
  const [requestPageData, setRequestPageData] = useState<ShowtimeRequestPage | null>(null);
  const [loadError, setLoadError] = useState('');
  const [showtimeLoadError, setShowtimeLoadError] = useState('');
  const [moviesReloadKey, setMoviesReloadKey] = useState(0);
  const [requestsReloadKey, setRequestsReloadKey] = useState(0);
  const [activeView, setActiveView] = useState<PortalView>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('requested') === '1' || params.get('tab') === 'requests'
      ? 'REQUESTS'
      : 'MOVIES';
  });
  const [activeTab, setActiveTab] = useState<StatusTab>('ALL');
  const [activeShowtimeTab, setActiveShowtimeTab] = useState<ShowtimeTab>('ALL');
  const [requestPage, setRequestPage] = useState(1);
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const moviesTabId = useId();
  const requestsTabId = useId();
  const moviesPanelId = useId();
  const requestsPanelId = useId();
  const filterFromId = useId();
  const filterToId = useId();

  const [toastMessage, setToastMessage] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('submitted') === '1') {
      const title = params.get('title')?.trim();
      return title
        ? `Đã gửi hồ sơ phim "${title}" cho Quản trị viên phê duyệt.`
        : 'Đã gửi hồ sơ phim cho Quản trị viên phê duyệt.';
    }
    if (params.get('requested') === '1') {
      const title = params.get('title')?.trim();
      return title
        ? `Đã gửi yêu cầu suất chiếu cho phim "${title}".`
        : 'Đã gửi yêu cầu suất chiếu cho Quản trị viên.';
    }
    return null;
  });
  const loadingMovies = !locked && movies === null && !loadError;
  const loadingRequests = !locked && requestPageData === null && !showtimeLoadError;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('submitted') || params.has('requested') || params.has('title')) {
      const nextTab =
        params.get('requested') === '1' || params.get('tab') === 'requests' ? '?tab=requests' : '';
      window.history.replaceState(null, '', `${window.location.pathname}${nextTab}`);
    }
  }, []);

  const switchPortalView = (nextView: PortalView) => {
    setActiveView(nextView);
    const nextSearch = nextView === 'REQUESTS' ? '?tab=requests' : '';
    window.history.replaceState(null, '', `${window.location.pathname}${nextSearch}`);
  };

  useEffect(() => {
    if (locked) return;
    let active = true;
    fetchOwnMovies()
      .then((items) => {
        if (!active) return;
        setLoadError('');
        setMovies(items);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(error)) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent('/distributor')}`, true);
          return;
        }
        setLoadError(
          extractDistributorErrorMessage(error, 'Không thể tải danh sách hồ sơ phim của bạn.'),
        );
      });
    return () => {
      active = false;
    };
  }, [locked, clearSession, moviesReloadKey]);

  useEffect(() => {
    if (locked) return;
    let active = true;
    fetchOwnShowtimeRequests({
      page: requestPage,
      size: 20,
      status: activeShowtimeTab,
      dateFrom: filterDateFrom || undefined,
      dateTo: filterDateTo || undefined,
    })
      .then((pageData) => {
        if (!active) return;
        setShowtimeLoadError('');
        setRequestPageData(pageData);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(error)) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent('/distributor')}`, true);
          return;
        }
        setShowtimeLoadError(
          extractDistributorErrorMessage(error, 'Không thể tải danh sách yêu cầu suất chiếu.'),
        );
      });
    return () => {
      active = false;
    };
  }, [
    locked,
    clearSession,
    requestPage,
    activeShowtimeTab,
    filterDateFrom,
    filterDateTo,
    requestsReloadKey,
  ]);

  const approvedMovies = useMemo(
    () => (movies ?? []).filter((m) => m.status === 'APPROVED'),
    [movies],
  );

  const showtimeCounts: ShowtimeRequestStatusCounts = requestPageData?.counts ?? {
    ALL: 0,
    PENDING: 0,
    ACCEPTED: 0,
    REJECTED: 0,
    SCHEDULED: 0,
  };
  const visibleRequests = requestPageData?.items ?? [];
  const totalRequestPages = requestPageData
    ? Math.max(1, Math.ceil(requestPageData.totalItems / requestPageData.size))
    : 1;

  const counts = useMemo(() => {
    const map: Record<StatusTab, number> = {
      ALL: movies?.length ?? 0,
      DRAFT: 0,
      PENDING: 0,
      APPROVED: 0,
      REJECTED: 0,
    };
    for (const m of movies ?? []) {
      map[m.status] += 1;
    }
    return map;
  }, [movies]);

  const visibleMovies = useMemo(() => {
    if (!movies) return [];
    if (activeTab === 'ALL') return movies;
    return movies.filter((m) => m.status === activeTab);
  }, [movies, activeTab]);

  return (
    <div className="distributor-portal">
      <header className="portal-header">
        <div className="portal-command-bar">
          <div className="portal-command-title">
            <h1 className="page-title">Cổng Nhà phát hành</h1>
            <p className="page-tagline">
              Quản lý hồ sơ phim, yêu cầu suất chiếu và theo dõi trạng thái phê duyệt.
            </p>
          </div>
          {!locked && (
            <div className="portal-command-actions">
              <Link to="/distributor/revenue" className="btn btn-outline portal-revenue-link">
                <svg
                  className="portal-btn-svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 3v18h18" />
                  <path d="M18 17V9" />
                  <path d="M13 17V5" />
                  <path d="M8 17v-3" />
                </svg>
                <span>Doanh thu</span>
              </Link>
            </div>
          )}
        </div>
      </header>

      {status && status !== 'ACTIVE' && <DistributorStatusNotice status={status} />}

      <DistributorNotifications key={session?.userId} />

      {!locked && (
        <div className="portal-workspace">
          <div className="portal-feature-bar">
            <div className="portal-view-bar" role="tablist" aria-label="Chuyển mục quản lý">
              <button
                id={moviesTabId}
                type="button"
                role="tab"
                aria-selected={activeView === 'MOVIES'}
                aria-controls={moviesPanelId}
                className={`portal-view-btn ${activeView === 'MOVIES' ? 'is-active' : ''}`}
                onClick={() => switchPortalView('MOVIES')}
              >
                <span>Hồ sơ phim</span>
                <span className="portal-tab-badge sr-tabular">{counts.ALL}</span>
              </button>
              <button
                id={requestsTabId}
                type="button"
                role="tab"
                aria-selected={activeView === 'REQUESTS'}
                aria-controls={requestsPanelId}
                className={`portal-view-btn ${activeView === 'REQUESTS' ? 'is-active' : ''}`}
                onClick={() => switchPortalView('REQUESTS')}
              >
                <span>Yêu cầu suất chiếu</span>
                <span className="portal-tab-badge sr-tabular">{showtimeCounts.ALL}</span>
              </button>
            </div>

            <div className="portal-feature-actions">
              {activeView === 'MOVIES' ? (
                <button
                  type="button"
                  className="portal-submit-btn"
                  onClick={() => navigate('/distributor/movies/new')}
                >
                  <svg className="portal-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                    <line
                      x1="12"
                      y1="5"
                      x2="12"
                      y2="19"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                    <line
                      x1="5"
                      y1="12"
                      x2="19"
                      y2="12"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span>Gửi hồ sơ phim</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="portal-submit-btn"
                  onClick={() => navigate('/distributor/showtime-requests/new?from=requests')}
                >
                  <svg className="portal-btn-svg" viewBox="0 0 24 24" aria-hidden="true">
                    <line
                      x1="12"
                      y1="5"
                      x2="12"
                      y2="19"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                    <line
                      x1="5"
                      y1="12"
                      x2="19"
                      y2="12"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span>Xin suất chiếu</span>
                </button>
              )}
            </div>
          </div>

          {activeView === 'MOVIES' && (
            <section
              id={moviesPanelId}
              role="tabpanel"
              aria-labelledby={moviesTabId}
              className="distributor-film-list-section"
            >
              <div className="portal-section-head">
                <h2>Hồ sơ phim của tôi</h2>
                {movies && movies.length > 0 && (
                  <div
                    className="portal-tabs"
                    role="tablist"
                    aria-label="Lọc theo trạng thái hồ sơ"
                  >
                    {TAB_ORDER.map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === tab.key}
                        className={`portal-tab-btn ${activeTab === tab.key ? 'is-active' : ''}`}
                        onClick={() => setActiveTab(tab.key)}
                      >
                        <span>{tab.label}</span>
                        <span className="portal-tab-badge">{counts[tab.key]}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {loadingMovies && (
                <p className="distributor-note" role="status">
                  Đang tải danh sách phim…
                </p>
              )}
              {!loadingMovies && loadError && (
                <div className="distributor-error-box" role="alert">
                  <span>
                    <span aria-hidden="true">(!) </span>
                    {loadError}
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline distributor-retry-btn"
                    onClick={() => {
                      setLoadError('');
                      setMoviesReloadKey((k) => k + 1);
                    }}
                  >
                    Thử lại
                  </button>
                </div>
              )}
              {!loadingMovies && !loadError && movies && movies.length === 0 && (
                <div className="distributor-empty-block">
                  <p className="distributor-note">
                    Bạn chưa có hồ sơ phim nào. Nhấn “Gửi hồ sơ phim” để tạo bản nháp hoặc gửi duyệt
                    phim mới.
                  </p>
                  <div className="distributor-empty-actions">
                    <button
                      type="button"
                      className="btn btn-outline distributor-edit-btn"
                      onClick={() => navigate('/distributor/movies/new')}
                    >
                      Gửi hồ sơ phim mới
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline distributor-edit-btn"
                      onClick={() => navigate('/distributor/showtime-requests/new')}
                    >
                      Xin suất chiếu
                    </button>
                  </div>
                </div>
              )}
              {!loadingMovies &&
                !loadError &&
                movies &&
                movies.length > 0 &&
                visibleMovies.length === 0 && (
                  <p className="distributor-note" role="status">
                    Không có hồ sơ phim nào ở trạng thái “
                    {TAB_ORDER.find((t) => t.key === activeTab)?.label}”.
                  </p>
                )}
              {!loadingMovies && !loadError && visibleMovies.length > 0 && (
                <ul className="distributor-film-list">
                  {visibleMovies.map((movie) => {
                    const canEdit = movie.status === 'DRAFT' || movie.status === 'REJECTED';
                    const badge = STATUS_BADGE[movie.status];
                    const badgeClass =
                      movie.status === 'REJECTED'
                        ? 'distributor-status-badge is-rejected'
                        : movie.status === 'APPROVED'
                          ? 'distributor-status-badge is-approved'
                          : movie.status === 'PENDING'
                            ? 'distributor-status-badge is-pending'
                            : 'distributor-status-badge';
                    return (
                      <li key={movie.id} className="distributor-film-card">
                        <div className="distributor-card-poster">
                          <MoviePoster
                            src={movie.posterUrl}
                            title={movie.title}
                            className="distributor-poster-img"
                          />
                        </div>
                        <div className="distributor-card-body">
                          <div className="distributor-card-top">
                            <span className={badgeClass}>
                              <StatusDot status={movie.status} />
                              {badge.label}
                            </span>
                            <span className="distributor-meta-pill">{movie.ageRating}</span>
                          </div>

                          <h3 className="distributor-card-title">{movie.title}</h3>

                          {movie.genres.length > 0 && (
                            <p className="distributor-card-genres">{movie.genres.join(', ')}</p>
                          )}
                          <p className="distributor-card-duration">{movie.durationMin} phút</p>

                          {movie.status === 'REJECTED' && movie.rejectionReason && (
                            <p className="distributor-card-reason" title={movie.rejectionReason}>
                              Lý do: {movie.rejectionReason}
                            </p>
                          )}

                          {(movie.reviewedByName || movie.reviewedAt) && (
                            <p className="sr-request-reviewer">
                              {movie.reviewedByName ? `Người duyệt: ${movie.reviewedByName}` : ''}
                              {movie.reviewedByName && movie.reviewedAt ? ', ' : ''}
                              {movie.reviewedAt
                                ? `Ngày duyệt: ${formatViDateTime(movie.reviewedAt)}`
                                : ''}
                            </p>
                          )}

                          {(canEdit || movie.status === 'APPROVED') && (
                            <div className="distributor-card-actions">
                              {canEdit && (
                                <button
                                  type="button"
                                  className="btn btn-outline distributor-edit-btn"
                                  onClick={() => navigate(`/distributor/movies/${movie.id}/edit`)}
                                >
                                  {movie.status === 'REJECTED' ? 'Sửa và gửi lại' : 'Chỉnh sửa'}
                                </button>
                              )}
                              {movie.status === 'APPROVED' && (
                                <button
                                  type="button"
                                  className="btn btn-outline distributor-edit-btn"
                                  onClick={() =>
                                    navigate(
                                      `/distributor/showtime-requests/new?movieId=${encodeURIComponent(movie.id)}`,
                                    )
                                  }
                                >
                                  Xin suất chiếu
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {activeView === 'REQUESTS' && (
            <section
              id={requestsPanelId}
              role="tabpanel"
              aria-labelledby={requestsTabId}
              className="distributor-film-list-section"
            >
              <div className="portal-section-head">
                <h2>Yêu cầu suất chiếu của tôi</h2>
                {(showtimeCounts.ALL > 0 || filterDateFrom || filterDateTo) && (
                  <div
                    className="portal-tabs"
                    role="tablist"
                    aria-label="Lọc yêu cầu suất chiếu theo trạng thái"
                  >
                    {SHOWTIME_TAB_ORDER.map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={activeShowtimeTab === tab.key}
                        className={`portal-tab-btn ${activeShowtimeTab === tab.key ? 'is-active' : ''}`}
                        onClick={() => {
                          setActiveShowtimeTab(tab.key);
                          setRequestPage(1);
                        }}
                      >
                        <span>{tab.label}</span>
                        <span className="portal-tab-badge sr-tabular">
                          {showtimeCounts[tab.key]}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {(showtimeCounts.ALL > 0 || filterDateFrom || filterDateTo) && (
                <div className="sr-filter-bar" aria-label="Lọc yêu cầu suất chiếu theo khoảng ngày">
                  <div className="sr-filter-field">
                    <label htmlFor={filterFromId}>Từ ngày</label>
                    <input
                      id={filterFromId}
                      type="date"
                      value={filterDateFrom}
                      max={filterDateTo || undefined}
                      onChange={(e) => {
                        setFilterDateFrom(e.target.value);
                        setRequestPage(1);
                      }}
                    />
                  </div>
                  <div className="sr-filter-field">
                    <label htmlFor={filterToId}>Đến ngày</label>
                    <input
                      id={filterToId}
                      type="date"
                      value={filterDateTo}
                      min={filterDateFrom || undefined}
                      onChange={(e) => {
                        setFilterDateTo(e.target.value);
                        setRequestPage(1);
                      }}
                    />
                  </div>
                  {(filterDateFrom || filterDateTo) && (
                    <button
                      type="button"
                      className="btn btn-outline sr-filter-clear"
                      onClick={() => {
                        setFilterDateFrom('');
                        setFilterDateTo('');
                        setRequestPage(1);
                      }}
                    >
                      Xóa lọc ngày
                    </button>
                  )}
                </div>
              )}

              {loadingRequests && (
                <p className="distributor-note" role="status">
                  Đang tải danh sách yêu cầu suất chiếu…
                </p>
              )}
              {!loadingRequests && showtimeLoadError && (
                <div className="distributor-error-box" role="alert">
                  <span>
                    <span aria-hidden="true">(!) </span>
                    {showtimeLoadError}
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline distributor-retry-btn"
                    onClick={() => {
                      setShowtimeLoadError('');
                      setRequestsReloadKey((k) => k + 1);
                    }}
                  >
                    Thử lại
                  </button>
                </div>
              )}
              {!loadingRequests &&
                !showtimeLoadError &&
                requestPageData &&
                showtimeCounts.ALL === 0 &&
                !filterDateFrom &&
                !filterDateTo && (
                  <div className="distributor-empty-block">
                    <p className="distributor-note">
                      Chưa có yêu cầu suất chiếu nào. Với các phim đã được duyệt, bạn có thể nhấn
                      “Xin suất chiếu” để đề xuất lịch chiếu với Quản trị viên.
                    </p>
                    <div className="distributor-empty-actions">
                      <button
                        type="button"
                        className="btn btn-outline distributor-edit-btn"
                        onClick={() => navigate('/distributor/showtime-requests/new?from=requests')}
                      >
                        Xin suất chiếu
                      </button>
                      {approvedMovies.length === 0 && (
                        <button
                          type="button"
                          className="btn btn-outline distributor-edit-btn"
                          onClick={() => navigate('/distributor/movies/new')}
                        >
                          Gửi hồ sơ phim mới
                        </button>
                      )}
                    </div>
                  </div>
                )}
              {!loadingRequests &&
                !showtimeLoadError &&
                requestPageData &&
                (showtimeCounts.ALL > 0 || filterDateFrom || filterDateTo) &&
                visibleRequests.length === 0 && (
                  <p className="distributor-note" role="status">
                    Không có yêu cầu suất chiếu nào phù hợp với bộ lọc hiện tại.
                  </p>
                )}
              {!loadingRequests && !showtimeLoadError && visibleRequests.length > 0 && (
                <>
                  <ul className="sr-request-list">
                    {visibleRequests.map((req) => {
                      const badge = SHOWTIME_BADGE[req.status];
                      return (
                        <li key={req.id} className="sr-request-card">
                          <div className="sr-request-top">
                            <h3 className="sr-request-title" title={req.movieTitle}>
                              {req.movieTitle}
                            </h3>
                            <span className={badge.className}>
                              <ShowtimeStatusIcon status={req.status} />
                              {badge.label}
                            </span>
                          </div>
                          <div className="sr-request-meta">
                            <span className="sr-meta-item">
                              {formatViDate(req.dateFrom)} - {formatViDate(req.dateTo)}
                            </span>
                            <span className="sr-meta-item sr-tabular">
                              {req.showingsPerDay} suất/ngày
                            </span>
                          </div>
                          {req.preferredTimes.length > 0 && (
                            <div className="sr-request-times" aria-label="Khung giờ mong muốn">
                              {req.preferredTimes.map((time) => (
                                <span key={time} className="sr-time-badge sr-tabular">
                                  {time}
                                </span>
                              ))}
                            </div>
                          )}
                          {req.notes && <p className="sr-request-notes">Ghi chú: {req.notes}</p>}
                          {req.status === 'SCHEDULED' && (
                            <div className="sr-scheduled-slots">
                              <p className="sr-scheduled-heading">Suất chiếu đã xếp lịch:</p>
                              {req.scheduledShowtimes && req.scheduledShowtimes.length > 0 ? (
                                <ul className="sr-scheduled-list">
                                  {req.scheduledShowtimes.map((slot) => {
                                    const { date, time } = formatSlotDateTime(slot.startTime);
                                    return (
                                      <li key={slot.id} className="sr-scheduled-item sr-tabular">
                                        <span>
                                          {date} {time}
                                        </span>
                                        <span className="sr-scheduled-room">{slot.roomName}</span>
                                      </li>
                                    );
                                  })}
                                </ul>
                              ) : (
                                <p className="sr-request-notes">
                                  Đang đồng bộ danh sách suất chiếu.
                                </p>
                              )}
                            </div>
                          )}
                          {req.status === 'REJECTED' && req.rejectReason && (
                            <p className="distributor-card-reason" role="note">
                              Lý do từ chối: {req.rejectReason}
                            </p>
                          )}
                          {(req.reviewedByName || req.reviewedAt) && (
                            <p className="sr-request-reviewer">
                              {req.reviewedByName ? `Người duyệt: ${req.reviewedByName}` : ''}
                              {req.reviewedByName && req.reviewedAt ? ', ' : ''}
                              {req.reviewedAt
                                ? `Ngày duyệt: ${formatViDateTime(req.reviewedAt)}`
                                : ''}
                            </p>
                          )}
                          {req.status === 'REJECTED' && (
                            <div className="distributor-card-actions">
                              <button
                                type="button"
                                className="btn btn-outline distributor-edit-btn"
                                onClick={() =>
                                  navigate(
                                    `/distributor/showtime-requests/new?movieId=${encodeURIComponent(req.movieId)}&from=requests`,
                                  )
                                }
                              >
                                Tạo yêu cầu mới
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {requestPageData && totalRequestPages > 1 && (
                    <nav className="sr-pagination" aria-label="Phân trang yêu cầu suất chiếu">
                      <button
                        type="button"
                        className="btn btn-outline sr-page-btn"
                        disabled={requestPage <= 1}
                        onClick={() => setRequestPage((p) => Math.max(1, p - 1))}
                      >
                        Trang trước
                      </button>
                      <span className="sr-page-info sr-tabular">
                        Trang {requestPage} / {totalRequestPages} ({requestPageData.totalItems} yêu
                        cầu)
                      </span>
                      <button
                        type="button"
                        className="btn btn-outline sr-page-btn"
                        disabled={requestPage >= totalRequestPages}
                        onClick={() => setRequestPage((p) => Math.min(totalRequestPages, p + 1))}
                      >
                        Trang sau
                      </button>
                    </nav>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      )}
      {toastMessage && (
        <Toast variant="success" message={toastMessage} onDismiss={() => setToastMessage(null)} />
      )}
    </div>
  );
}
