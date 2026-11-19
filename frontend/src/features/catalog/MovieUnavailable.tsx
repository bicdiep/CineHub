import { useEffect } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';

const RETURN_DELAY_MS = 4000;

/** UC06 A1: the movie is not available; show a message and return to the movie list. */
export function MovieUnavailable() {
  useEffect(() => {
    const timer = window.setTimeout(() => navigate('/', true), RETURN_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="notice notice-warning unavailable" role="alert">
      <strong>(!) Phim này hiện không còn khả dụng.</strong>
      <p>Bạn sẽ được đưa về danh sách phim sau vài giây.</p>
      <p>
        <Link to="/" className="text-link">
          Về danh sách phim ngay
        </Link>
      </p>
    </div>
  );
}
