import { useCallback } from 'react';
import { navigate } from '../../app/router.js';
import { useAuth } from '../auth/AuthContext.js';
import { TicketPricingPanel } from './TicketPricingPanel.js';

export function AdminPricingPage() {
  const { clearSession } = useAuth();

  const handleSessionExpired = useCallback(() => {
    clearSession();
    const here = window.location.pathname + window.location.search;
    navigate(`/login?next=${encodeURIComponent(here)}`, true);
  }, [clearSession]);

  return (
    <div className="admin-pricing-page">
      <TicketPricingPanel onSessionExpired={handleSessionExpired} />
    </div>
  );
}
