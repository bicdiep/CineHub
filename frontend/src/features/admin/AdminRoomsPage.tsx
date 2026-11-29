import { useCallback } from 'react';
import { navigate } from '../../app/router.js';
import { useAuth } from '../auth/AuthContext.js';
import { RoomsManagementPanel } from './RoomsManagementPanel.js';

export function AdminRoomsPage() {
  const { clearSession } = useAuth();

  const handleSessionExpired = useCallback(() => {
    clearSession();
    const here = window.location.pathname + window.location.search;
    navigate(`/login?next=${encodeURIComponent(here)}`, true);
  }, [clearSession]);

  return (
    <div className="admin-rooms-page">
      <RoomsManagementPanel onSessionExpired={handleSessionExpired} />
    </div>
  );
}
