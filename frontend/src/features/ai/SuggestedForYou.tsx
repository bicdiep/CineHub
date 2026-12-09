import { useEffect, useState } from 'react';
import { navigate } from '../../app/router.js';
import { MovieCard } from '../../shared/components/Card/MovieCard.js';
import { ApiError } from '../../shared/api/http.js';
import { useAuth } from '../auth/AuthContext.js';
import { fetchSuggestions } from './suggestionsApi.js';
import type { SuggestionsView } from './suggestionsApi.js';

type State =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: SuggestionsView };

/**
 * UC23 View AI Personalized Suggestions, extending UC04 after the movie list is displayed.
 * Only a logged-in Customer sees it; the UC04 list below stays usable while it loads or fails.
 */
export function SuggestedForYou() {
  const { session } = useAuth();
  if (session?.role !== 'CUSTOMER') return null;
  return <SuggestionsSection key={session.userId} />;
}

function SuggestionsSection() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // One request per opening (or per "Thử lại"). `active` makes a late, obsolete or abandoned
  // response harmless: it can never overwrite what the Customer is looking at (UC23 special req.).
  useEffect(() => {
    let active = true;
    fetchSuggestions().then(
      (view) => {
        if (active) setState({ status: 'ready', view });
      },
      (error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          // UC23 A5: expired session goes to UC02 and comes back here afterwards.
          const here = window.location.pathname + window.location.search;
          navigate(`/login?next=${encodeURIComponent(here)}`, true);
          return;
        }
        setState({ status: 'error' });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  function retry() {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }

  return (
    <section
      className="suggestions"
      aria-labelledby="suggestions-title"
      aria-busy={state.status === 'loading' || undefined}
    >
      <h2 id="suggestions-title" className="section-title">
        {state.status === 'ready' ? state.view.title : 'Gợi ý dành cho bạn'}
      </h2>

      {state.status === 'loading' && (
        <p className="center-note" role="status">
          Đang tìm gợi ý phù hợp cho bạn… Bạn vẫn có thể duyệt phim bên dưới.
        </p>
      )}

      {state.status === 'error' && (
        // Network error / 5xx: small error inside the section only, UC04 stays untouched (A4).
        <div className="notice notice-error" role="alert">
          <strong>(!) Không thể tải gợi ý lúc này.</strong>
          <p>Bạn vẫn có thể duyệt và đặt vé bình thường.</p>
          <button type="button" className="btn btn-outline btn-compact" onClick={retry}>
            Thử lại
          </button>
        </div>
      )}

      {state.status === 'ready' && <SuggestionsResult view={state.view} />}
    </section>
  );
}

function SuggestionsResult({ view }: { view: SuggestionsView }) {
  // Only label === 'AI' is personalized; every other list is a clearly labelled general list.
  const general = view.label !== 'AI';
  const limitReached =
    view.fallbackReason === 'DAILY_LIMIT_REACHED' || view.fallbackReason === 'SYSTEM_LIMIT_REACHED';

  return (
    <>
      {general && <span className="badge suggestions-badge">Danh sách chung</span>}

      {view.message && (
        <div className={`notice ${limitReached ? 'notice-warning' : 'notice-info'}`} role="status">
          <strong>{limitReached ? '(!) ' : '(i) '}</strong>
          {view.message}
        </div>
      )}

      {view.items.length > 0 && (
        <ul className="movie-grid suggestions-grid">
          {view.items.map((item) => (
            <li key={item.movie.id} className="suggestion-item">
              <MovieCard movie={item.movie} />
              {/* Rendered as plain text: React escapes it. */}
              {item.reason && <p className="suggestion-reason">{item.reason}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
