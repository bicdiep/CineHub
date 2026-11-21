import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate, useLocation } from '../../app/router.js';
import { MovieCard } from '../../shared/components/Card/MovieCard.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { FilterChip } from '../../shared/components/Chip/FilterChip.js';
import { formatDuration } from '../../shared/utils/format.js';
import { fetchMovies } from './catalogApi.js';
import type { MovieGroup, MovieSummary } from './catalogApi.js';
import { LoadError } from './LoadError.js';

interface GroupOption {
  value: MovieGroup;
  param: string;
  label: string;
}

const GROUPS: GroupOption[] = [
  { value: 'NOW_SHOWING', param: 'dang-chieu', label: 'Đang chiếu' },
  { value: 'COMING_SOON', param: 'sap-chieu', label: 'Sắp chiếu' },
];

/** Screen 01 - Home Page / Movie List (UC04 Browse Movies). */
export function HomePage() {
  const { search } = useLocation();
  const groupParam = new URLSearchParams(search).get('nhom');
  const group = GROUPS.find((g) => g.param === groupParam) ?? GROUPS[0]!;

  return (
    <div className="home">
      <section className="home-intro">
        <h1 className="page-title">CineHub</h1>
        <p className="page-tagline">Đặt vé xem phim nhanh chóng</p>
      </section>

      <FeaturedBanner />

      {/* UC04 step 3: switch between the two groups (kept in the URL for Back). */}
      <div className="chip-row" role="group" aria-label="Nhóm phim">
        {GROUPS.map((g, i) => (
          <FilterChip
            key={g.value}
            active={g.value === group.value}
            onClick={() => navigate(i === 0 ? '/' : `/?nhom=${g.param}`, true)}
          >
            {g.label}
          </FilterChip>
        ))}
      </div>

      {/* Remounted per group, so each group starts from its own first page. */}
      <MovieGroupList key={group.value} group={group} />
    </div>
  );
}

type ListState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; movies: MovieSummary[]; total: number; page: number };

function MovieGroupList({ group }: { group: GroupOption }) {
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);

  // UC04 step 2: first page of the group.
  useEffect(() => {
    let active = true;
    fetchMovies(group.value).then(
      (page) => {
        if (active)
          setList({ status: 'ready', movies: page.data, total: page.meta.total, page: 1 });
      },
      () => {
        if (active) setList({ status: 'error' });
      },
    );
    return () => {
      active = false;
    };
  }, [group.value, attempt]);

  function retry() {
    setList({ status: 'loading' });
    setAttempt((n) => n + 1);
  }

  // UC04 step 4: progressive loading ("Xem thêm phim").
  async function loadMore() {
    if (list.status !== 'ready' || loadingMore) return;
    setMoreError(false);
    setLoadingMore(true);
    try {
      const next = await fetchMovies(group.value, list.page + 1);
      setList((cur) => {
        if (cur.status !== 'ready') return cur;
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

  return (
    <section aria-labelledby="movie-group-title">
      <h2 id="movie-group-title" className="section-title">
        {group.label}
        {list.status === 'ready' && list.total > 0 && (
          <span className="section-count"> ({list.total} phim)</span>
        )}
      </h2>

      {list.status === 'loading' && (
        <p className="center-note" role="status">
          Đang tải danh sách phim…
        </p>
      )}

      {list.status === 'error' && (
        // UC04 A2 - Movie data cannot be loaded.
        <LoadError message="Không thể tải danh sách phim." onRetry={retry} />
      )}

      {list.status === 'ready' && list.movies.length === 0 && (
        // UC04 A1 - No movies available.
        <div className="empty-state" role="status">
          <span className="empty-icon" aria-hidden="true">
            🎬
          </span>
          <p>Hiện chưa có phim nào trong mục “{group.label}”.</p>
        </div>
      )}

      {list.status === 'ready' && list.movies.length > 0 && (
        <>
          <ul className="movie-grid">
            {list.movies.map((movie) => (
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
          {list.movies.length < list.total && (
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
  );
}

/** Featured banner: the newest Now Showing movies, switched with the dots. */
function FeaturedBanner() {
  const [featured, setFeatured] = useState<MovieSummary[]>([]);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    let active = true;
    // Decorative: if it fails, the list below shows its own error state with "Thử lại".
    fetchMovies('NOW_SHOWING', 1, 3).then(
      (page) => {
        if (active) setFeatured(page.data);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  const movie = featured[index];
  if (!movie) return null;
  return (
    <section className="featured" aria-label="Phim nổi bật">
      <Link to={`/movies/${movie.id}`} className="featured-link">
        <MoviePoster src={movie.posterUrl} title={movie.title} className="featured-poster" />
        <div className="featured-info">
          <span className="badge badge-featured">PHIM NỔI BẬT</span>
          <p className="featured-title">{movie.title}</p>
          <p className="featured-meta">
            {formatDuration(movie.durationMin)}
            {movie.genres.length > 0 && ` · ${movie.genres.join(', ')}`}
          </p>
        </div>
      </Link>
      {featured.length > 1 && (
        <div className="featured-dots">
          {featured.map((m, i) => (
            <button
              key={m.id}
              type="button"
              className={`dot${i === index ? ' is-active' : ''}`}
              aria-label={`Phim nổi bật ${i + 1}: ${m.title}`}
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
            >
              <span aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
