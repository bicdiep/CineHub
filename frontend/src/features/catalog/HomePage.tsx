import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Link } from '../../app/Link.js';
import { navigate, useLocation } from '../../app/router.js';
import { MovieCard } from '../../shared/components/Card/MovieCard.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { FilterChip } from '../../shared/components/Chip/FilterChip.js';
import { formatDuration } from '../../shared/utils/format.js';
import { fetchMovies } from './catalogApi.js';
import type { MovieGroup, MovieSummary } from './catalogApi.js';
import { SuggestedForYou } from '../ai/SuggestedForYou.js';
import { LoadError } from './LoadError.js';
import { MovieGridSkeleton, SkeletonRegion } from '../../shared/components/Skeleton/Skeleton.js';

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
      <FeaturedBanner />

      {/* UC23 extends UC04 at "Movie list displayed": Customers only. */}
      <SuggestedForYou />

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
        <SkeletonRegion label="Đang tải danh sách phim…">
          <MovieGridSkeleton />
        </SkeletonRegion>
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
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; pointerId: number } | null>(null);
  const suppressClickRef = useRef(false);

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
  const goPrev = () => setIndex((cur) => (cur - 1 + featured.length) % featured.length);
  const goNext = () => setIndex((cur) => (cur + 1) % featured.length);

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (featured.length <= 1 || event.button !== 0) return;
    suppressClickRef.current = false;
    const startX = event.clientX;
    dragStartRef.current = { x: startX, pointerId: event.pointerId };
    setDragging(true);

    const onMove = (moveEvent: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start || start.pointerId !== moveEvent.pointerId) return;
      const delta = moveEvent.clientX - start.x;
      if (Math.abs(delta) > 5) suppressClickRef.current = true;
      setDragX(Math.max(-160, Math.min(160, delta)));
    };

    const onEnd = (endEvent: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start || start.pointerId !== endEvent.pointerId) return;
      const delta = endEvent.clientX - start.x;
      dragStartRef.current = null;
      setDragging(false);
      setDragX(0);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (delta <= -35) {
        setIndex((cur) => (cur + 1) % featured.length);
      } else if (delta >= 35) {
        setIndex((cur) => (cur - 1 + featured.length) % featured.length);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  const total = featured.length;
  const virtualIndex = index - dragX / 130;

  return (
    <section className="featured" aria-label="Giới thiệu CineHub và Phim đang chiếu">
      <svg className="hero-arc-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <clipPath id="hero-cinema-arc" clipPathUnits="objectBoundingBox">
            <path d="M 0,0 Q 0.5,0.075 1,0 L 1,1 Q 0.5,0.925 0,1 Z" />
          </clipPath>
        </defs>
      </svg>
      <div className="featured-card hero-split">
        <div className="hero-brand-panel">
          <ul className="hero-feature-pills" aria-label="Tiện ích đặt vé CineHub">
            <li className="hero-feature-pill">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect
                  x="3"
                  y="3"
                  width="7"
                  height="7"
                  rx="1"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <rect
                  x="14"
                  y="3"
                  width="7"
                  height="7"
                  rx="1"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <rect
                  x="3"
                  y="14"
                  width="7"
                  height="7"
                  rx="1"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <path
                  d="M14 14h3v3h-3zm4 4h3v3h-3zm-4 3h2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span>Vé QR tức thì</span>
            </li>
            <li className="hero-feature-pill">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect
                  x="2"
                  y="4"
                  width="20"
                  height="14"
                  rx="2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <path
                  d="M8 21h8"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span>2D / 3D / IMAX</span>
            </li>
          </ul>

          <h1 className="hero-headline">Chọn ghế đẹp, vào rạp ngay</h1>
          <p className="featured-pitch">
            Xem lịch chiếu mới nhất, chọn vị trí ghế trên sơ đồ phòng chiếu và nhận vé QR ngay sau
            khi thanh toán.
          </p>
          <div className="featured-actions">
            <Link to="/search" className="btn btn-hero-ghost">
              Tìm lịch chiếu
            </Link>
          </div>
        </div>

        {movie && (
          <div className="hero-showcase-panel">
            <div className="hero-showcase-top">
              <span className="badge badge-featured">Đang chiếu nổi bật</span>
              {featured.length > 1 && (
                <span className="featured-counter" aria-live="polite">
                  {String(index + 1).padStart(2, '0')} / {String(featured.length).padStart(2, '0')}
                </span>
              )}
            </div>

            <div className="featured-carousel">
              {featured.length > 1 && (
                <button
                  type="button"
                  className="featured-arrow"
                  aria-label="Phim nổi bật trước"
                  onClick={goPrev}
                >
                  <svg
                    className="featured-arrow-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M15 18l-6-6 6-6" />
                  </svg>
                </button>
              )}

              <div className="featured-center-col">
                <div
                  className={`featured-stage${dragging ? ' is-dragging' : ''}`}
                  onPointerDown={handlePointerDown}
                  onDragStart={(event) => event.preventDefault()}
                  onClickCapture={(event) => {
                    if (suppressClickRef.current) {
                      event.preventDefault();
                      event.stopPropagation();
                      suppressClickRef.current = false;
                    }
                  }}
                >
                  {featured.map((item, i) => {
                    let offset = (((i - virtualIndex) % total) + total) % total;
                    if (offset > total / 2) offset -= total;
                    const absOffset = Math.abs(offset);
                    const isCenter = i === index;
                    const translateX = Math.sin(offset * 1.15) * 92;
                    const scale = Math.max(0.76, 1 - absOffset * 0.2);
                    const rotateY = -offset * 22;
                    const opacity = Math.max(0.42, 1 - absOffset * 0.45);
                    const blurPx = Math.min(2.8, absOffset * 2.4);
                    const zIndex = Math.round(100 - absOffset * 30);

                    return (
                      <div
                        key={item.id}
                        className={`featured-orbit-card${isCenter ? ' is-center' : ''}`}
                        style={{
                          transform: `translate3d(${translateX}px, 0, 0) scale(${scale}) rotateY(${rotateY}deg)`,
                          opacity,
                          filter: blurPx > 0.05 ? `blur(${blurPx.toFixed(2)}px)` : 'none',
                          zIndex,
                        }}
                      >
                        {isCenter ? (
                          <Link
                            to={`/movies/${item.id}`}
                            className="featured-orbit-trigger"
                            ariaLabel={`Xem chi tiết ${item.title}`}
                          >
                            <MoviePoster
                              src={item.posterUrl}
                              title={item.title}
                              className="featured-poster"
                              eager
                            />
                          </Link>
                        ) : (
                          <button
                            type="button"
                            className="featured-orbit-trigger"
                            aria-label={`Chọn phim ${item.title}`}
                            onClick={() => setIndex(i)}
                          >
                            <MoviePoster
                              src={item.posterUrl}
                              title={item.title}
                              className="featured-poster"
                            />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="featured-info">
                  <Link to={`/movies/${movie.id}`} className="featured-title-link">
                    <h2 className="featured-title" title={movie.title}>
                      {movie.title}
                    </h2>
                  </Link>
                  <p className="featured-meta">
                    <span>{formatDuration(movie.durationMin)}</span>
                    {movie.genres.length > 0 && (
                      <span className="featured-genres">{movie.genres.join(', ')}</span>
                    )}
                  </p>
                </div>
              </div>

              {featured.length > 1 && (
                <button
                  type="button"
                  className="featured-arrow"
                  aria-label="Phim nổi bật tiếp theo"
                  onClick={goNext}
                >
                  <svg
                    className="featured-arrow-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                </button>
              )}
            </div>

            <div className="featured-actions featured-cta-row">
              <Link to={`/movies/${movie.id}`} className="btn btn-hero-ghost">
                Chi tiết
              </Link>
              <Link to={`/movies/${movie.id}/showtimes`} className="btn btn-hero-primary">
                Đặt vé
              </Link>
            </div>
          </div>
        )}

        {/* Decorative Curved TV / Cinema Monitor Bezel Controls */}
        <div className="hero-tv-bezel" aria-hidden="true">
          <span className="hero-tv-led" />
          <svg className="hero-tv-icon" viewBox="0 0 24 24">
            <path
              d="M18.36 6.64a9 9 0 1 1-12.73 0"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <line
              x1="12"
              y1="2"
              x2="12"
              y2="12"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          <svg className="hero-tv-icon" viewBox="0 0 24 24">
            <polygon
              points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path
              d="M15.54 8.46a5 5 0 0 1 0 7.07"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          <svg className="hero-tv-icon" viewBox="0 0 24 24">
            <polyline
              points="15 3 21 3 21 9"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points="9 21 3 21 3 15"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <line
              x1="21"
              y1="3"
              x2="14"
              y2="10"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <line
              x1="3"
              y1="21"
              x2="10"
              y2="14"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </div>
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
