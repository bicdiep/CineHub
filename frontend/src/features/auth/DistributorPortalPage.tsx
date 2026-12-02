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
  { id: 'uc11', label: 'UC11 · Gửi hồ sơ phim', path: '/distributor/movies/new' },
  { id: 'uc12', label: 'UC12 · Yêu cầu suất chiếu', path: null },
  { id: 'uc13', label: 'UC13 · Theo dõi trạng thái duyệt', path: null },
  { id: 'uc14', label: 'UC14 · Doanh thu phim', path: null },
] as const;

const STATUS_BADGE: Record<DistributorMovieStatus, { icon: string; label: string }> = {
  DRAFT: { icon: '✎', label: 'Nháp' },
  PENDING: { icon: '⏳', label: 'Chờ duyệt' },
  APPROVED: { icon: '✓', label: 'Đã duyệt' },
  REJECTED: { icon: '✕', label: 'Bị từ chối' },
};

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
    <section className="auth-card wide">
      <h1>Cổng Nhà phân phối</h1>
      {status && status !== 'ACTIVE' && <DistributorStatusNotice status={status} />}
      <ul className="portal-menu">
        {PORTAL_FUNCTIONS.map((item) => {
          const isDisabled = locked || item.path === null;
          return (
            <li key={item.id}>
              <button
                type="button"
                className={item.path && !locked ? 'btn btn-primary' : 'btn btn-outline'}
                disabled={isDisabled}
                aria-disabled={isDisabled}
                title={
                  locked
                    ? 'Chức năng bị khóa cho đến khi tài khoản được duyệt'
                    : item.path === null
                      ? 'Chức năng đang được phát triển'
                      : undefined
                }
                onClick={() => {
                  if (!locked && item.path) navigate(item.path);
                }}
              >
                {item.label}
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
              Bạn chưa có hồ sơ phim nào. Nhấn “UC11 · Gửi hồ sơ phim” để tạo bản nháp hoặc gửi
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
                      : 'distributor-status-badge';
                return (
                  <li key={movie.id} className="distributor-film-item">
                    <div className="distributor-film-meta">
                      <strong>{movie.title}</strong>
                      <span>
                        {movie.ageRating} · {movie.durationMin} phút
                        {movie.genres.length > 0 ? ` · ${movie.genres.join(', ')}` : ''}
                      </span>
                    </div>
                    <div className="distributor-film-actions">
                      <span className={badgeClass}>
                        <span aria-hidden="true">{badge.icon} </span>
                        {badge.label}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => navigate(`/distributor/movies/${movie.id}/edit`)}
                        >
                          {movie.status === 'REJECTED' ? 'Sửa & gửi lại' : 'Chỉnh sửa'}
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
    </section>
  );
}
