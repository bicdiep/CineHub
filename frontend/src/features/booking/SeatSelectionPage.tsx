import { useEffect } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { StepIndicator } from '../../shared/components/StepIndicator/StepIndicator.js';
import { useAuth } from '../auth/AuthContext.js';
import { seatSelectionPath } from './bookingPaths.js';

/**
 * Entry point of step 3/5 (UC07 Select Seats). CH-69 only opens this step from a selected
 * showtime; the seat map itself is delivered by the UC07 UI item, which replaces this body.
 */
export function SeatSelectionPage({ showtimeId }: { showtimeId: string }) {
  const { session } = useAuth();
  const target = seatSelectionPath(showtimeId);

  // UC06 A4 / UC08 A6: booking needs a logged-in Customer.
  useEffect(() => {
    if (!session) navigate(`/login?next=${encodeURIComponent(target)}`, true);
  }, [session, target]);
  if (!session) return null;

  return (
    <div className="booking-page">
      <StepIndicator current={3} />
      <div className="notice notice-info" role="status">
        <strong>Sơ đồ ghế (bước 3/5)</strong>
        <p>Suất chiếu #{showtimeId} đã được chọn. Màn hình chọn ghế đang được phát triển (UC07).</p>
        <p>
          <Link to="/" className="text-link">
            Về danh sách phim
          </Link>
        </p>
      </div>
    </div>
  );
}
