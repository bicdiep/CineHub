import { useState } from 'react';
import { navigate, useLocation } from '../../app/router.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { ADMIN_SCHEDULE_PATH } from './adminApi.js';
import type { AdminToastMessage } from './adminApi.js';
import { DistributorApprovalsPanel } from './DistributorApprovalsPanel.js';
import { FilmApprovalsPanel } from './FilmApprovalsPanel.js';
import { ShowtimeRequestsPanel } from './ShowtimeRequestsPanel.js';
import { ShowtimeScheduleHandoffPanel } from './ShowtimeScheduleHandoffPanel.js';

type AdminTab = 'DISTRIBUTORS' | 'MOVIES' | 'SHOWTIME_REQUESTS';

const TAB_PATHS: Record<AdminTab, string> = {
  DISTRIBUTORS: '/admin/distributors',
  MOVIES: '/admin/movies',
  SHOWTIME_REQUESTS: '/admin/showtime-requests',
};

function normalizeAdminPath(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

function isScheduleHandoffPath(normalizedPath: string): boolean {
  return normalizedPath === ADMIN_SCHEDULE_PATH || normalizedPath === '/admin/schedule';
}

function activeTabForPath(normalizedPath: string): AdminTab {
  if (normalizedPath === '/admin/movies') return 'MOVIES';
  if (normalizedPath === '/admin/showtime-requests' || isScheduleHandoffPath(normalizedPath)) {
    return 'SHOWTIME_REQUESTS';
  }
  return 'DISTRIBUTORS';
}

export function AdminPortalPage() {
  const { path, search } = useLocation();
  const normalizedPath = normalizeAdminPath(path);
  const isScheduleHandoff = isScheduleHandoffPath(normalizedPath);
  const activeTab = activeTabForPath(normalizedPath);
  const [toast, setToast] = useState<AdminToastMessage | null>(null);

  function switchTab(nextTab: AdminTab) {
    const targetPath = TAB_PATHS[nextTab];
    if (normalizedPath !== targetPath || search !== '') {
      navigate(targetPath);
    }
  }

  return (
    <div className="admin-portal">
      <header className="admin-header">
        <h1 className="page-title">Quản trị phê duyệt</h1>
        <p className="page-tagline">
          Xét duyệt hồ sơ Nhà phát hành, hồ sơ phim và yêu cầu suất chiếu
        </p>
      </header>

      <nav className="admin-tabs" aria-label="Phân hệ xét duyệt Quản trị viên">
        <button
          type="button"
          aria-current={activeTab === 'DISTRIBUTORS' ? 'page' : undefined}
          className={`tab${activeTab === 'DISTRIBUTORS' ? ' is-active' : ''}`}
          onClick={() => switchTab('DISTRIBUTORS')}
        >
          Duyệt Nhà phát hành
        </button>
        <button
          type="button"
          aria-current={activeTab === 'MOVIES' ? 'page' : undefined}
          className={`tab${activeTab === 'MOVIES' ? ' is-active' : ''}`}
          onClick={() => switchTab('MOVIES')}
        >
          Duyệt Phim
        </button>
        <button
          type="button"
          aria-current={
            activeTab === 'SHOWTIME_REQUESTS' && !isScheduleHandoff ? 'page' : undefined
          }
          className={`tab${activeTab === 'SHOWTIME_REQUESTS' ? ' is-active' : ''}`}
          onClick={() => switchTab('SHOWTIME_REQUESTS')}
        >
          Yêu cầu suất chiếu
        </button>
      </nav>

      {isScheduleHandoff ? (
        <ShowtimeScheduleHandoffPanel />
      ) : activeTab === 'DISTRIBUTORS' ? (
        <DistributorApprovalsPanel onToast={setToast} />
      ) : activeTab === 'MOVIES' ? (
        <FilmApprovalsPanel onToast={setToast} />
      ) : (
        <ShowtimeRequestsPanel onToast={setToast} />
      )}

      {toast && (
        <Toast variant={toast.variant} message={toast.message} onDismiss={() => setToast(null)} />
      )}
    </div>
  );
}
