import { useCallback, useEffect, useState } from 'react';
import { navigate, useLocation } from '../../app/router.js';
import { MovieCard } from '../../shared/components/Card/MovieCard.js';
import { FilterChip } from '../../shared/components/Chip/FilterChip.js';
import { MovieGridSkeleton, SkeletonRegion } from '../../shared/components/Skeleton/Skeleton.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { fetchGenres, searchMovies } from './catalogApi.js';
import type { Genre, MovieGroup, MovieSummary, SearchCriteria } from './catalogApi.js';
import { LoadError } from './LoadError.js';

const DEBOUNCE_MS = 300;

const STATUS_OPTIONS: { value: MovieGroup; label: string }[] = [
  { value: 'NOW_SHOWING', label: 'Đang chiếu' },
  { value: 'COMING_SOON', label: 'Sắp chiếu' },
];

/** The cinema's time zone, the same one the server uses to decide what "today" is (NFR10). */
const CINEMA_TIME_ZONE = 'Asia/Ho_Chi_Minh';

/** Today in the cinema's calendar, as YYYY-MM-DD (the `min` of the date input). */
function todayLocal(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CINEMA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** "1,3" -> ['1', '3']; anything that is not a list of ids is ignored. */
function readGenreIds(value: string | null): string[] {
  const ids = (value ?? '').split(',').filter((id) => /^[1-9]\d{0,18}$/.test(id));
  return [...new Set(ids)].slice(0, 10);
}

function readCriteria(search: string): SearchCriteria {
  const p = new URLSearchParams(search);
  const status = p.get('status');
  return {
    q: p.get('q') ?? '',
    genres: readGenreIds(p.get('genre')),
    status: status === 'ALL' ? '' : status === 'COMING_SOON' ? 'COMING_SOON' : 'NOW_SHOWING',
    date: /^\d{4}-\d{2}-\d{2}$/.test(p.get('date') ?? '') ? p.get('date')! : '',
  };
}

function toSearchString(c: SearchCriteria): string {
  const p = new URLSearchParams();
  if (c.q.trim()) p.set('q', c.q);
  if (c.genres.length) p.set('genre', c.genres.join(','));
  if (c.status === '') p.set('status', 'ALL');
  else if (c.status === 'COMING_SOON') p.set('status', 'COMING_SOON');
  if (c.date) p.set('date', c.date);
  const s = p.toString();
  return s ? `?${s}` : '';
}

type ResultState =
  | { status: 'error'; key: string }
  | { status: 'ready'; key: string; movies: MovieSummary[]; total: number; page: number };

/** UC05 - Search & Filter Movies. The criteria live in the URL so Back and links keep them. */
export function SearchPage() {
  const { search } = useLocation();
  const criteria = readCriteria(search);

  // The box keeps what the person types at once; the URL (and the request) follow after a pause.
  const [text, setText] = useState(criteria.q);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [result, setResult] = useState<ResultState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);

  // A result is only current for the URL and retry it was fetched for; otherwise it is loading.
  const queryKey = `${search}#${attempt}`;
  const current = result && result.key === queryKey ? result : null;
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const dismissToast = useCallback(() => setDismissedKey(queryKey), [queryKey]);
  const today = todayLocal();
  const dateInvalid = criteria.date !== '' && criteria.date < today; // UC05 A2

  function update(next: Partial<SearchCriteria>) {
    navigate(`/search${toSearchString({ ...criteria, ...next })}`, true);
  }

  // Keep the box in step with Back / "Xóa bộ lọc" (state adjusted while rendering, not in an effect).
  const [syncedQ, setSyncedQ] = useState(criteria.q);
  if (criteria.q !== syncedQ) {
    setSyncedQ(criteria.q);
    setText(criteria.q);
  }

  // Debounce: write the keyword to the URL once typing pauses. The filters are read from the URL
  // when the timer fires, so a chip clicked during the pause is not overwritten by stale values.
  useEffect(() => {
    if (text === criteria.q) return;
    const timer = window.setTimeout(() => {
      const latest = readCriteria(window.location.search);
      navigate(`/search${toSearchString({ ...latest, q: text })}`, true);
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new text restarts the pause
  }, [text]);

  useEffect(() => {
    let active = true;
    // Chips are optional: without them the search by keyword, status and date still works.
    fetchGenres().then(
      (list) => {
        if (active) setGenres(list);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  // UC05 steps 4-5: run the search. A2: invalid criteria never reach the server.
  useEffect(() => {
    if (dateInvalid) return;
    let active = true;
    searchMovies(criteria).then(
      (page) => {
        if (active)
          setResult({
            status: 'ready',
            key: queryKey,
            movies: page.data,
            total: page.meta.total,
            page: 1,
          });
      },
      () => {
        if (active) setResult({ status: 'error', key: queryKey });
      },
    );
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the URL string
  }, [queryKey, dateInvalid]);

  async function loadMore() {
    if (current?.status !== 'ready' || loadingMore) return;
    setMoreError(false);
    setLoadingMore(true);
    try {
      const next = await searchMovies(criteria, current.page + 1);
      setResult((cur) => {
        if (cur?.status !== 'ready') return cur;
        const known = new Set(cur.movies.map((m) => m.id));
        return {
          ...cur,
          movies: [...cur.movies, ...next.data.filter((m) => !known.has(m.id))],
          total: next.meta.total,
          page: cur.page + 1,
        };
      });
    } catch {
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  const hasCriteria = Boolean(
    criteria.q.trim() ||
    criteria.genres.length > 0 ||
    criteria.status !== 'NOW_SHOWING' ||
    criteria.date,
  );

  const activeFilterCount = criteria.genres.length + (criteria.date ? 1 : 0);
  const [filtersOpen, setFiltersOpen] = useState(() => activeFilterCount > 0);
  const selectedGenres = genres.filter((g) => criteria.genres.includes(g.id));
  function toggleGenre(id: string) {
    update({
      genres: criteria.genres.includes(id)
        ? criteria.genres.filter((x) => x !== id)
        : [...criteria.genres, id],
    });
  }

  // UC05 A1: tell the person there is nothing to show (once per search, until dismissed).
  const showEmptyToast =
    !dateInvalid &&
    current?.status === 'ready' &&
    current.movies.length === 0 &&
    dismissedKey !== queryKey;

  return (
    <div className="home search-page">
      {showEmptyToast && (
        <Toast
          variant="warning"
          message="Không tìm thấy bộ phim nào phù hợp với từ khóa hoặc bộ lọc đã chọn!"
          onDismiss={dismissToast}
        />
      )}
      <header className="search-header">
        <h1 className="page-title">Tìm phim</h1>
        <p className="page-tagline">
          Tìm nhanh theo tên phim, trạng thái, thể loại hoặc ngày chiếu
        </p>
      </header>

      <section className="search-toolbar-card" aria-label="Thanh tìm kiếm và bộ lọc phim">
        <div className="search-toolbar-row">
          <div className="search-input-wrap">
            <svg
              className="search-input-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="search"
              aria-label="Tìm theo tên phim"
              className="search-input has-icon"
              placeholder="Tìm theo tên phim…"
              value={text}
              maxLength={100}
              autoComplete="off"
              onChange={(e) => setText(e.target.value)}
            />
            {text && (
              <button
                type="button"
                className="search-clear-btn"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => {
                  setText('');
                  update({ q: '' });
                }}
              >
                ✕
              </button>
            )}
          </div>

          <div className="search-status-pills" role="group" aria-label="Trạng thái chiếu">
            {STATUS_OPTIONS.map((o) => (
              <FilterChip
                key={o.value}
                active={criteria.status === o.value}
                onClick={() => update({ status: criteria.status === o.value ? '' : o.value })}
              >
                {o.label}
              </FilterChip>
            ))}
          </div>

          <button
            type="button"
            className={`filter-toggle-btn${filtersOpen || activeFilterCount > 0 ? ' is-active' : ''}`}
            aria-expanded={filtersOpen}
            aria-controls="search-filter-panel"
            onClick={() => setFiltersOpen((o) => !o)}
          >
            <svg
              className="filter-toggle-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
            <span>Bộ lọc</span>
            {activeFilterCount > 0 && (
              <span
                className="filter-count-badge"
                aria-label={`${activeFilterCount} bộ lọc đang bật`}
              >
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {(selectedGenres.length > 0 || criteria.date) && (
          <div className="active-filters-strip" aria-label="Bộ lọc đang áp dụng">
            {selectedGenres.map((g) => (
              <button
                key={g.id}
                type="button"
                className="active-filter-tag"
                onClick={() => toggleGenre(g.id)}
                aria-label={`Bỏ lọc thể loại ${g.name}`}
              >
                <span>Thể loại: {g.name}</span>
                <span aria-hidden="true">✕</span>
              </button>
            ))}
            {criteria.date && (
              <button
                type="button"
                className="active-filter-tag"
                onClick={() => update({ date: '' })}
                aria-label={`Bỏ lọc ngày ${criteria.date}`}
              >
                <span>Ngày: {criteria.date.split('-').reverse().join('/')}</span>
                <span aria-hidden="true">✕</span>
              </button>
            )}
            {hasCriteria && (
              <button
                type="button"
                className="active-filter-clear"
                onClick={() => {
                  setText('');
                  navigate('/search', true);
                }}
              >
                Xóa tất cả
              </button>
            )}
          </div>
        )}

        {filtersOpen && (
          <div id="search-filter-panel" className="search-filter-panel">
            {genres.length > 0 && (
              <div className="filter-group">
                <p className="filter-label" id="filter-genre">
                  Thể loại
                </p>
                <div className="chip-row" role="group" aria-labelledby="filter-genre">
                  {genres.map((g) => (
                    <FilterChip
                      key={g.id}
                      active={criteria.genres.includes(g.id)}
                      onClick={() => toggleGenre(g.id)}
                    >
                      {g.name}
                    </FilterChip>
                  ))}
                </div>
              </div>
            )}

            <div className="filter-bottom-row">
              <div className="filter-group filter-date">
                <label className="filter-label" htmlFor="filter-date-input">
                  Ngày chiếu
                </label>
                <input
                  id="filter-date-input"
                  type="date"
                  className="search-input"
                  min={today}
                  value={criteria.date}
                  aria-invalid={dateInvalid || undefined}
                  aria-describedby={dateInvalid ? 'filter-date-error' : undefined}
                  onChange={(e) => update({ date: e.target.value })}
                />
                {dateInvalid && (
                  <p id="filter-date-error" className="field-error" role="alert">
                    (!) Ngày chiếu không được ở trong quá khứ.
                  </p>
                )}
              </div>

              {hasCriteria && (
                // UC05 A3 - Clear filters.
                <button
                  type="button"
                  className="btn btn-outline btn-compact"
                  onClick={() => {
                    setText('');
                    navigate('/search', true);
                  }}
                >
                  Xóa bộ lọc
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <section aria-labelledby="search-result-title" className="search-results">
        <h2 id="search-result-title" className="section-title">
          Kết quả
          {!dateInvalid && current?.status === 'ready' && (
            <span className="section-count" role="status">
              {' '}
              ({current.total} phim)
            </span>
          )}
        </h2>

        {!dateInvalid && current === null && (
          <SkeletonRegion label="Đang tìm phim…">
            <MovieGridSkeleton />
          </SkeletonRegion>
        )}

        {!dateInvalid && current?.status === 'error' && (
          <LoadError
            message="Không thể tìm phim lúc này."
            onRetry={() => setAttempt((n) => n + 1)}
          />
        )}

        {!dateInvalid && current?.status === 'ready' && current.movies.length === 0 && (
          // UC05 A1 - No matching movies.
          <div className="empty-state" role="status">
            <span className="empty-icon" aria-hidden="true">
              🎬
            </span>
            <p>Không tìm thấy phim nào phù hợp.</p>
            {hasCriteria && <p>Hãy thử đổi từ khóa hoặc bỏ bớt bộ lọc.</p>}
          </div>
        )}

        {!dateInvalid && current?.status === 'ready' && current.movies.length > 0 && (
          <>
            <ul className="movie-grid">
              {current.movies.map((movie) => (
                <li key={movie.id}>
                  <MovieCard movie={movie} />
                </li>
              ))}
            </ul>
            {moreError && (
              <p className="field-error load-more-error" role="alert">
                (!) Không thể tải thêm phim. Vui lòng thử lại.
              </p>
            )}
            {current.movies.length < current.total && (
              <div className="load-more">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  aria-busy={loadingMore || undefined}
                >
                  {loadingMore ? 'Đang tải…' : 'Xem thêm phim'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
