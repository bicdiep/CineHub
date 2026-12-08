import { useEffect, useMemo, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import {
  extractDistributorErrorMessage,
  fetchOwnMovies,
  isSessionExpiredError,
} from '../distributor/distributorApi.js';
import type { DistributorMovie, DistributorMovieStatus } from '../distributor/distributorApi.js';
import { DistributorStatusNotice } from './StatusNotice.js';
import { useAuth } from './AuthContext.js';

type StatusTab = 'ALL' | DistributorMovieStatus;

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
  const [loadError, setLoadError] = useState('');
  const [activeTab, setActiveTab] = useState<StatusTab>('ALL');
  const [toastMessage, setToastMessage] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('submitted') === '1') {
      const title = params.get('title')?.trim();
      return title
        ? `Đã gửi hồ sơ phim "${title}" cho Quản trị viên phê duyệt.`
        : 'Đã gửi hồ sơ phim cho Quản trị viên phê duyệt.';
    }
    return null;
  });
  const loadingMovies = !locked && movies === null && !loadError;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('submitted') || params.has('title')) {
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
    return () => {
      active = false;
    };
  }, [locked, clearSession]);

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
      <header className="portal-header portal-command-bar">
        <div className="portal-command-title">
          <h1 className="page-title">Cổng Nhà phân phối</h1>
          <p className="page-tagline">
            Quản lý hồ sơ phim, theo dõi trạng thái duyệt và gửi phim phát hành mới.
          </p>
        </div>

        <div className="portal-command-actions">
          {!locked && (
            <Link to="/distributor/revenue" className="btn btn-outline">
              Doanh thu
            </Link>
          )}
          <button
            type="button"
            className="portal-submit-btn"
            disabled={locked}
            aria-disabled={locked}
            onClick={() => {
              if (!locked) navigate('/distributor/movies/new');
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
            <span>Gửi hồ sơ phim</span>
          </button>
        </div>
      </header>

      {status && status !== 'ACTIVE' && <DistributorStatusNotice status={status} />}

      {!locked && (
        <section className="distributor-film-list-section" aria-label="Hồ sơ phim của tôi">
          <div className="portal-section-head">
            <h2>Hồ sơ phim của tôi</h2>
            {movies && movies.length > 0 && (
              <div className="portal-tabs" role="tablist" aria-label="Lọc theo trạng thái hồ sơ">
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

                      {canEdit && (
                        <div className="distributor-card-actions">
                          <button
                            type="button"
                            className="btn btn-outline distributor-edit-btn"
                            onClick={() => navigate(`/distributor/movies/${movie.id}/edit`)}
                          >
                            {movie.status === 'REJECTED' ? 'Sửa và gửi lại' : 'Chỉnh sửa'}
                          </button>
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
      {toastMessage && (
        <Toast variant="success" message={toastMessage} onDismiss={() => setToastMessage(null)} />
      )}
    </div>
  );
}
