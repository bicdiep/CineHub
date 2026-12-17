import { useEffect, useState } from 'react';
import { navigate } from '../../app/router.js';
import { MovieCard } from '../../shared/components/Card/MovieCard.js';
import { ApiError } from '../../shared/api/http.js';
import { useAuth } from '../auth/AuthContext.js';
import { fetchSuggestions } from './suggestionsApi.js';
import type { SuggestionFallbackReason, SuggestionsView } from './suggestionsApi.js';

/** Used only when the server sends no message for a reached limit (UC23 A7). */
const LIMIT_TEXT: Partial<Record<SuggestionFallbackReason, string>> = {
  DAILY_LIMIT_REACHED: 'Bạn đã dùng hết lượt gợi ý AI hôm nay. Đây là danh sách chung.',
  SYSTEM_LIMIT_REACHED: 'Gợi ý AI tạm thời không khả dụng. Đây là danh sách chung.',
};
/** UC23 A4: an empty result without a server message must not leave the section blank. */
const EMPTY_TEXT = 'Hiện chưa có gợi ý. Bạn vẫn có thể duyệt phim bên dưới.';
/** The longest list the server returns, so the skeleton reserves its height. */
const SKELETON_CARDS = 5;

/** The client names general lists itself: they must never read as personalized (UC23). */
function sectionTitle(view: SuggestionsView): string {
  if (view.label === 'AI') return view.title;
  return view.label === 'POPULAR' ? 'Phim phổ biến' : 'Khám phá phim';
}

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
    // Sent on the next tick, so StrictMode's double mount in development sends one request only:
    // a second one would count as "the next request" after a profile change (UC23 A5).
    const timer = window.setTimeout(() => {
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
    }, 0);
    return () => {
      window.clearTimeout(timer);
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
        {state.status === 'ready' ? sectionTitle(state.view) : 'Gợi ý dành cho bạn'}
      </h2>

      {state.status === 'loading' && (
        <>
          <p className="center-note" role="status">
            Đang tìm gợi ý phù hợp cho bạn… Bạn vẫn có thể duyệt phim bên dưới.
          </p>
          <SuggestionsSkeleton />
        </>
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

  const message =
    view.message ??
    (view.fallbackReason ? LIMIT_TEXT[view.fallbackReason] : undefined) ??
    (view.items.length === 0 ? EMPTY_TEXT : null);

  return (
    <>
      {general && <span className="badge suggestions-badge">Danh sách chung</span>}

      {message && (
        <div className={`notice ${limitReached ? 'notice-warning' : 'notice-info'}`} role="status">
          <strong>{limitReached ? '(!) ' : '(i) '}</strong>
          {message}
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

/** Placeholder cards with the shape of MovieCard, so the UC04 list does not jump when they load. */
function SuggestionsSkeleton() {
  return (
    <ul className="movie-grid suggestions-skeleton" aria-hidden="true">
      {Array.from({ length: SKELETON_CARDS }, (_, i) => (
        <li key={i} className="suggestion-item">
          <div className="movie-card">
            <div className="movie-card-poster skeleton-block" />
            <div className="movie-card-body">
              <p className="movie-card-title skeleton-block">&nbsp;</p>
              <p className="movie-card-meta skeleton-block">&nbsp;</p>
              <p className="movie-card-meta skeleton-block">&nbsp;</p>
              <div className="movie-card-actions">
                <span className="btn btn-compact skeleton-block">Chi tiết</span>
                <span className="btn btn-compact skeleton-block">Đặt vé</span>
              </div>
            </div>
          </div>
          <p className="suggestion-reason skeleton-block">&nbsp;</p>
        </li>
      ))}
    </ul>
  );
}
