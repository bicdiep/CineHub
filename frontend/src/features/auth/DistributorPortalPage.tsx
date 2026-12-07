import { useEffect, useState } from 'react';
import { navigate } from '../../app/router.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import {
  extractDistributorErrorMessage,
  fetchOwnMovies,
  isSessionExpiredError,
} from '../distributor/distributorApi.js';
import type { DistributorMovie, DistributorMovieStatus } from '../distributor/distributorApi.js';
import { DistributorStatusNotice } from './StatusNotice.js';
import { useAuth } from './AuthContext.js';

const PORTAL_FUNCTIONS = [
  {
    id: 'submit-film',
    label: 'Gửi hồ sơ phim',
    description: 'Tạo bản nháp hoặc gửi phim mới để xét duyệt phát hành',
    path: '/distributor/movies/new',
  },
  {
    id: 'request-showtime',
    label: 'Yêu cầu suất chiếu',
    description: 'Đề xuất lịch chiếu tại các rạp trong hệ thống',
    path: null,
  },
  {
    id: 'track-approval',
    label: 'Theo dõi trạng thái duyệt',
    description: 'Xem tiến độ và phản hồi xét duyệt từng hồ sơ',
    path: null,
  },
  {
    id: 'film-revenue',
    label: 'Doanh thu phim',
    description: 'Thống kê lượng vé bán và doanh thu theo suất chiếu',
    path: null,
  },
] as const;

const STATUS_BADGE: Record<DistributorMovieStatus, { label: string }> = {
  DRAFT: { label: 'Bản nháp' },
  PENDING: { label: 'Chờ duyệt' },
  APPROVED: { label: 'Đã duyệt' },
  REJECTED: { label: 'Cần chỉnh sửa' },
};

function StatusDot({ status }: { status: DistributorMovieStatus }) {
  if (status === 'APPROVED') {
    return (
      <svg className="distributor-badge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  if (status === 'REJECTED') {
    return (
      <svg className="distributor-badge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    );
  }
  if (status === 'PENDING') {
    return (
      <svg className="distributor-badge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    );
  }
  return (
    <svg className="distributor-badge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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

  return (
    <div className="distributor-portal">
      <header className="portal-header">
        <h1 className="page-title">Cổng Nhà phân phối</h1>
        <p className="page-tagline">
          Quản lý hồ sơ phim, yêu cầu suất chiếu và theo dõi doanh thu phát hành
        </p>
      </header>
      {status && status !== 'ACTIVE' && <DistributorStatusNotice status={status} />}
      <ul className="portal-menu">
        {PORTAL_FUNCTIONS.map((item) => {
          const isDisabled = locked || item.path === null;
          return (
            <li key={item.id}>
              <button
                type="button"
                className={
                  item.path && !locked
                    ? 'portal-action-card is-primary'
                    : 'portal-action-card is-muted'
                }
                disabled={isDisabled}
                aria-disabled={isDisabled}
                onClick={() => {
                  if (!locked && item.path) navigate(item.path);
                }}
              >
                <span className="portal-action-head">
                  <strong>{item.label}</strong>
                  {item.path === null && <span className="portal-btn-sub">Sắp ra mắt</span>}
                </span>
                <span className="portal-action-desc">{item.description}</span>
              </button>
            </li>
          );
        })}
      </ul>

      {!locked && (
        <section className="distributor-film-list-section" aria-label="Hồ sơ phim của tôi">
          <h2>Hồ sơ phim của tôi</h2>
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
              Bạn chưa có hồ sơ phim nào. Chọn “Gửi hồ sơ phim” ở trên để tạo bản nháp hoặc gửi
              duyệt phim mới.
            </p>
          )}
          {!loadingMovies && !loadError && movies && movies.length > 0 && (
            <ul className="distributor-film-list">
              {movies.map((movie) => {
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
                  <li key={movie.id} className="distributor-film-item">
                    <div className="distributor-film-meta">
                      <strong>{movie.title}</strong>
                      <div className="distributor-film-tags">
                        <span className="distributor-meta-pill">{movie.ageRating}</span>
                        <span>{movie.durationMin} phút</span>
                        {movie.genres.length > 0 && <span>{movie.genres.join(', ')}</span>}
                      </div>
                    </div>
                    <div className="distributor-film-actions">
                      <span className={badgeClass}>
                        <StatusDot status={movie.status} />
                        {badge.label}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => navigate(`/distributor/movies/${movie.id}/edit`)}
                        >
                          {movie.status === 'REJECTED' ? 'Sửa và gửi lại' : 'Chỉnh sửa'}
                        </button>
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
