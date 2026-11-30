import { useState } from 'react';
import { navigate, usePath } from '../../app/router.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import type { AdminToastMessage } from './adminApi.js';
import { DistributorApprovalsPanel } from './DistributorApprovalsPanel.js';
import { FilmApprovalsPanel } from './FilmApprovalsPanel.js';

type AdminTab = 'DISTRIBUTORS' | 'MOVIES';

function activeTabForPath(path: string): AdminTab {
  if (path === '/admin/movies' || path === '/admin/movies/') return 'MOVIES';
  return 'DISTRIBUTORS';
}

export function AdminPortalPage() {
  const path = usePath();
  const activeTab = activeTabForPath(path);
  const [toast, setToast] = useState<AdminToastMessage | null>(null);

  function switchTab(nextTab: AdminTab) {
    const targetPath = nextTab === 'MOVIES' ? '/admin/movies' : '/admin/distributors';
    if (path !== targetPath) {
      navigate(targetPath);
    }
  }

  return (
    <div className="admin-portal">
      <header className="admin-header">
        <h1 className="page-title">Quản trị phê duyệt</h1>
        <p className="page-tagline">
          Xét duyệt hồ sơ Nhà phát hành và hồ sơ phim trước khi phát hành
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
      </nav>

      {activeTab === 'DISTRIBUTORS' ? (
        <DistributorApprovalsPanel onToast={setToast} />
      ) : (
        <FilmApprovalsPanel onToast={setToast} />
      )}

      {toast && (
        <Toast variant={toast.variant} message={toast.message} onDismiss={() => setToast(null)} />
      )}
    </div>
  );
}
