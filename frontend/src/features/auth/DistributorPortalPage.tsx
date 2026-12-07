import { useEffect, useMemo, useState } from 'react';
import { navigate } from '../../app/router.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import {
  extractDistributorErrorMessage,
  fetchOwnMovies,
  fetchOwnShowtimeRequests,
  isSessionExpiredError,
} from '../distributor/distributorApi.js';
import type {
  DistributorMovie,
  DistributorMovieStatus,
  ShowtimeRequestItem,
  ShowtimeRequestStatus,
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

const STATUS_BADGE: Record<DistributorMovieStatus, { label: string }> = {
  DRAFT: { label: 'Bản nháp' },
  PENDING: { label: 'Chờ duyệt' },
  APPROVED: { label: 'Đã duyệt' },
  REJECTED: { label: 'Cần chỉnh sửa' },
};

const TAB_ORDER: { key: StatusTab; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'REJECTED', label: 'Cần chỉnh sửa' },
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
  const [showtimeRequests, setShowtimeRequests] = useState<ShowtimeRequestItem[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [showtimeLoadError, setShowtimeLoadError] = useState('');
  const [activeView, setActiveView] = useState<PortalView>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('requested') === '1' || params.get('tab') === 'requests'
      ? 'REQUESTS'
      : 'MOVIES';
  });
  const [activeTab, setActiveTab] = useState<StatusTab>('ALL');
  const [activeShowtimeTab, setActiveShowtimeTab] = useState<ShowtimeTab>('ALL');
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
  const loadingRequests = !locked && showtimeRequests === null && !showtimeLoadError;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (
      params.has('submitted') ||
      params.has('requested') ||
      params.has('title') ||
      params.has('tab')
    ) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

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

    fetchOwnShowtimeRequests()
      .then((items) => {
        if (!active) return;
        setShowtimeLoadError('');
        setShowtimeRequests(items);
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
  }, [locked, clearSession]);

  const approvedMovies = useMemo(
    () => (movies ?? []).filter((m) => m.status === 'APPROVED'),
    [movies],
  );

  const showtimeCounts = useMemo(() => {
    const map: Record<ShowtimeTab, number> = {
      ALL: showtimeRequests?.length ?? 0,
      PENDING: 0,
      ACCEPTED: 0,
      SCHEDULED: 0,
      REJECTED: 0,
    };
    for (const r of showtimeRequests ?? []) {
      map[r.status] += 1;
    }
    return map;
  }, [showtimeRequests]);

  const visibleRequests = useMemo(() => {
    if (!showtimeRequests) return [];
    if (activeShowtimeTab === 'ALL') return showtimeRequests;
    return showtimeRequests.filter((r) => r.status === activeShowtimeTab);
  }, [showtimeRequests, activeShowtimeTab]);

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
        <div className="portal-command-title">
          <h1 className="page-title">Cổng Nhà phân phối</h1>
          <p className="page-tagline">
            Quản lý hồ sơ phim, yêu cầu suất chiếu và theo dõi trạng thái phê duyệt.
          </p>
        </div>
      </header>

      {status && status !== 'ACTIVE' && <DistributorStatusNotice status={status} />}

      {!locked && (
        <div className="portal-workspace">
          <div className="portal-feature-bar">
            <div className="portal-view-bar" role="tablist" aria-label="Chuyển mục quản lý">
              <button
                type="button"
                role="tab"
                aria-selected={activeView === 'MOVIES'}
                className={`portal-view-btn ${activeView === 'MOVIES' ? 'is-active' : ''}`}
                onClick={() => setActiveView('MOVIES')}
              >
                <span>Hồ sơ phim</span>
                <span className="portal-tab-badge sr-tabular">{counts.ALL}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeView === 'REQUESTS'}
                className={`portal-view-btn ${activeView === 'REQUESTS' ? 'is-active' : ''}`}
                onClick={() => setActiveView('REQUESTS')}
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
                  disabled={approvedMovies.length === 0}
                  aria-disabled={approvedMovies.length === 0}
                  onClick={() => {
                    if (approvedMovies.length > 0) {
                      navigate('/distributor/showtime-requests/new?from=requests');
                    }
                  }}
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
            <section className="distributor-film-list-section" aria-label="Hồ sơ phim của tôi">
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
                  <span aria-hidden="true">(!) </span>
                  {loadError}
                </div>
              )}
              {!loadingMovies && !loadError && movies && movies.length === 0 && (
                <p className="distributor-note">
                  Bạn chưa có hồ sơ phim nào. Nhấn “Gửi hồ sơ phim” ở trên để tạo bản nháp hoặc gửi
                  duyệt phim mới.
                </p>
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
              className="distributor-film-list-section"
              aria-label="Yêu cầu suất chiếu của tôi"
            >
              <div className="portal-section-head">
                <h2>Yêu cầu suất chiếu của tôi</h2>
                {showtimeRequests && showtimeRequests.length > 0 && (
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
                        onClick={() => setActiveShowtimeTab(tab.key)}
                      >
                        <span>{tab.label}</span>
                        <span className="portal-tab-badge">{showtimeCounts[tab.key]}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {loadingRequests && (
                <p className="distributor-note" role="status">
                  Đang tải danh sách yêu cầu suất chiếu…
                </p>
              )}
              {!loadingRequests && showtimeLoadError && (
                <div className="distributor-error-box" role="alert">
                  <span aria-hidden="true">(!) </span>
                  {showtimeLoadError}
                </div>
              )}
              {!loadingRequests &&
                !showtimeLoadError &&
                showtimeRequests &&
                showtimeRequests.length === 0 && (
                  <p className="distributor-note">
                    Chưa có yêu cầu suất chiếu nào. Với các phim đã được duyệt, bạn có thể nhấn “Xin
                    suất chiếu” để đề xuất lịch chiếu với Quản trị viên.
                  </p>
                )}
              {!loadingRequests &&
                !showtimeLoadError &&
                showtimeRequests &&
                showtimeRequests.length > 0 &&
                visibleRequests.length === 0 && (
                  <p className="distributor-note" role="status">
                    Không có yêu cầu suất chiếu nào ở trạng thái “
                    {SHOWTIME_TAB_ORDER.find((t) => t.key === activeShowtimeTab)?.label}”.
                  </p>
                )}
              {!loadingRequests && !showtimeLoadError && visibleRequests.length > 0 && (
                <ul className="sr-request-list">
                  {visibleRequests.map((req) => {
                    const badge = SHOWTIME_BADGE[req.status];
                    return (
                      <li key={req.id} className="sr-request-card">
                        <div className="sr-request-top">
                          <h3 className="sr-request-title" title={req.movieTitle}>
                            {req.movieTitle}
                          </h3>
                          <span className={badge.className}>{badge.label}</span>
                        </div>
                        <div className="sr-request-meta">
                          <span className="sr-meta-item">
                            {formatViDate(req.dateFrom)} – {formatViDate(req.dateTo)}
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
                        {req.status === 'REJECTED' && req.rejectReason && (
                          <p className="distributor-card-reason" role="note">
                            Lý do từ chối: {req.rejectReason}
                          </p>
                        )}
                        {req.reviewedByName && (
                          <p className="sr-request-reviewer">Người duyệt: {req.reviewedByName}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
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
