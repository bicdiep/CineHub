import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { formatDate, formatDuration, formatPrice } from '../../shared/utils/format.js';
import { formatsOf, lowestPrice } from './catalogApi.js';
import type { MovieDetails, Showtime } from './catalogApi.js';
import { LoadError } from './LoadError.js';
import { MovieUnavailable } from './MovieUnavailable.js';
import { useMovieWithShowtimes } from './useMovieWithShowtimes.js';

interface GalleryFrame {
  id: string;
  label: string;
  objectPosition: string;
  toneClass: string;
}

const GALLERY_FRAMES: GalleryFrame[] = [
  { id: 'frame-1', label: 'Toàn cảnh nhân vật', objectPosition: '50% 20%', toneClass: 'tone-daylight' },
  { id: 'frame-2', label: 'Cận cảnh biểu cảm', objectPosition: '50% 42%', toneClass: 'tone-warm' },
  { id: 'frame-3', label: 'Ánh sáng hoàng hôn', objectPosition: '25% 65%', toneClass: 'tone-sunset' },
  { id: 'frame-4', label: 'Khung hình ban đêm', objectPosition: '75% 30%', toneClass: 'tone-cobalt' },
  { id: 'frame-5', label: 'Khoảnh khắc đối thoại', objectPosition: '35% 50%', toneClass: 'tone-neutral' },
  { id: 'frame-6', label: 'Bối cảnh thành phố', objectPosition: '65% 75%', toneClass: 'tone-crisp' },
];

/** Screen 04 - Movie Details, step 1/5 (UC06 steps 1-3, A1-A3). */
export function MovieDetailsPage({ movieId }: { movieId: string }) {
  const { state, retry } = useMovieWithShowtimes(movieId);

  return (
    <div className="booking-page details-editorial-page">
      {state.status !== 'ready' && <BackLink to="/" label="Danh sách phim" />}
      {state.status === 'loading' && (
        <p className="center-note" role="status">
          Đang tải thông tin phim…
        </p>
      )}
      {state.status === 'error' && (
        <LoadError message="Không thể tải thông tin phim." onRetry={retry} />
      )}
      {state.status === 'not-found' && <MovieUnavailable />}
      {state.status === 'ready' && (
        <MovieDetailsView movie={state.movie} showtimes={state.showtimes} />
      )}
    </div>
  );
}

export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className="back-link" ariaLabel={`Quay lại ${label}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="back-link-icon">
        <path
          d="M15 5l-7 7 7 7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span>Quay lại {label}</span>
    </Link>
  );
}

function MovieDetailsView({ movie, showtimes }: { movie: MovieDetails; showtimes: Showtime[] }) {
  const [trailerMessage, setTrailerMessage] = useState(false);
  const [activeFrame, setActiveFrame] = useState<GalleryFrame | null>(null);
  const formats = formatsOf(showtimes);
  const fromPrice = lowestPrice(showtimes);
  const hasShowtimes = showtimes.length > 0;
  const releaseYear = movie.releaseDate?.slice(0, 4) || '2025';
  const groupLabel = movie.group === 'COMING_SOON' ? 'Sắp chiếu' : 'Đang chiếu';

  useEffect(() => {
    if (!activeFrame) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveFrame(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activeFrame]);

  return (
    <>
      <article className="details-editorial">
        {/* Full-bleed Backdrop extending behind BackLink + Bottom Blur + Airy CineHub Sky Gradient */}
        <div className="details-backdrop-band">
          <div className="details-backdrop-media" aria-hidden="true">
            {movie.posterUrl ? (
              <>
                <img src={movie.posterUrl} alt="" className="details-hero-backdrop" />
                <img src={movie.posterUrl} alt="" className="details-hero-backdrop-blur" />
              </>
            ) : (
              <div className="details-hero-backdrop details-hero-fallback">
                <div className="details-backdrop-placeholder">
                  <svg
                    className="details-backdrop-placeholder-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="3" y="4" width="18" height="16" rx="3" />
                    <circle cx="8.5" cy="9.5" r="1.5" />
                    <path d="M21 16l-5-5-6 6-2.5-2.5L3 19" />
                  </svg>
                  <span>Ảnh bìa phim</span>
                </div>
              </div>
            )}
            <div className="details-hero-scrim" />
          </div>
          <div className="details-backdrop-feather" aria-hidden="true" />

          <div className="details-backdrop-topbar">
            <BackLink to="/" label="Danh sách phim" />
          </div>
        </div>

        {/* Main Above-the-Fold Content on Airy CineHub Gradient */}
        <div className="details-stage-inner">
          <div className="details-info-grid">
            <div className="details-poster-col">
              <div className="details-poster-frame">
                <MoviePoster
                  src={movie.posterUrl}
                  title={movie.title}
                  className="details-editorial-poster"
                  eager
                />
              </div>
              {movie.trailerUrl ? (
                <a
                  className="btn btn-primary details-trailer-btn"
                  href={movie.trailerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span aria-hidden="true">▶</span> Xem trailer
                </a>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary details-trailer-btn"
                  onClick={() => setTrailerMessage(true)}
                >
                  <span aria-hidden="true">▶</span> Xem trailer
                </button>
              )}
              {trailerMessage && (
                // UC06 A3: the poster stays and a short message is shown.
                <p className="details-trailer-note" role="status">
                  (!) Trailer hiện chưa thể phát. Các thông tin khác của phim vẫn hiển thị đầy đủ.
                </p>
              )}
            </div>

            <div className="details-copy-col">
              <header className="details-hero-header">
                <h1 className="details-editorial-title">{movie.title}</h1>
                <p className="details-editorial-meta">
                  <span className="details-meta-badge">{groupLabel}</span>
                  <span>{releaseYear}</span>
                  <span>{formatDuration(movie.durationMin)}</span>
                  {formats.length > 0 && <span>{formats.join(', ')}</span>}
                </p>
              </header>

              <div className="details-info-glass">
                <dl className="details-credits">
                  <div className="details-credit-row">
                    <dt>Khởi chiếu</dt>
                    <dd>{formatDate(movie.releaseDate)}</dd>
                  </div>
                  {formats.length > 0 && (
                    <div className="details-credit-row">
                      <dt>Định dạng</dt>
                      <dd>{formats.join(' / ')}</dd>
                    </div>
                  )}
                </dl>

                <section className="details-synopsis" aria-labelledby="synopsis-title">
                  <h2 id="synopsis-title" className="details-section-heading">
                    Nội dung phim
                  </h2>
                  <p>{movie.synopsis}</p>
                </section>

                {movie.genres.length > 0 && (
                  <ul className="details-genre-pills" aria-label="Thể loại">
                    {movie.genres.map((genre) => (
                      <li key={genre} className="details-genre-pill">
                        {genre}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>

          <a href="#gallery-title" className="details-scroll-cue">
            <span>Khoảnh khắc phim</span>
            <svg
              className="details-gallery-chevron"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </a>
        </div>

        {/* Gentle CineHub Airy Canvas for Gallery */}
        <div className="details-cobalt-canvas">
          {/* Editorial Gallery Grid */}
          <section className="details-gallery-section" aria-labelledby="gallery-title">
            <h2 id="gallery-title" className="details-gallery-title-sr">
              Khoảnh khắc phim
            </h2>

            <div className="details-gallery-grid">
              {GALLERY_FRAMES.map((frame) => (
                <button
                  key={frame.id}
                  type="button"
                  className={`details-gallery-item ${frame.toneClass}`}
                  onClick={() => setActiveFrame(frame)}
                  aria-label={`Xem khung hình: ${frame.label}`}
                >
                  {movie.posterUrl ? (
                    <img
                      src={movie.posterUrl}
                      alt={`${movie.title} - ${frame.label}`}
                      className="details-gallery-img"
                      style={{ objectPosition: frame.objectPosition }}
                      loading="lazy"
                    />
                  ) : (
                    <span className="details-gallery-placeholder" aria-hidden="true">
                      {frame.label}
                    </span>
                  )}
                  <span className="details-gallery-caption">{frame.label}</span>
                </button>
              ))}
            </div>

            <blockquote className="details-quote">
              “{movie.synopsis.split(/[.!?]/)[0] || movie.title}.”
            </blockquote>
          </section>
        </div>

        {/* White Editorial Footer Strip + Showtime Preview Strip */}
        <footer className="details-editorial-footer">
          <div className="details-footer-bar">
            <div className="details-footer-title">
              <strong>{movie.title}</strong>
              <span aria-hidden="true">|</span>
              <span>{formatDuration(movie.durationMin)}</span>
            </div>
            <div className="details-footer-actions">
              {hasShowtimes ? (
                <Link to={`/movies/${movie.id}/showtimes`} className="btn btn-primary">
                  Chọn suất chiếu
                </Link>
              ) : (
                <span className="details-footer-status">Sắp có suất chiếu</span>
              )}
            </div>
          </div>

          {hasShowtimes && (
            <div className="details-showtime-strip" aria-label="Suất chiếu sắp tới">
              {showtimes.slice(0, 4).map((st) => (
                <Link
                  key={st.id}
                  to={`/movies/${movie.id}/showtimes`}
                  className="details-showtime-tile"
                >
                  <span className="details-showtime-time">{st.time}</span>
                  <span className="details-showtime-meta">
                    {formatDate(st.date)} / {st.room.screenType}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </footer>
      </article>

      {activeFrame && (
        <div
          className="details-lightbox"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lightbox-title"
          onClick={() => setActiveFrame(null)}
        >
          <div className="details-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="details-lightbox-head">
              <h3 id="lightbox-title" className="details-lightbox-title">
                {movie.title} — {activeFrame.label}
              </h3>
              <button
                type="button"
                className="details-lightbox-close"
                onClick={() => setActiveFrame(null)}
                aria-label="Đóng khung hình"
              >
                ✕
              </button>
            </div>
            <div className={`details-lightbox-media ${activeFrame.toneClass}`}>
              {movie.posterUrl ? (
                <img
                  src={movie.posterUrl}
                  alt={`${movie.title} - ${activeFrame.label}`}
                  style={{ objectPosition: activeFrame.objectPosition }}
                />
              ) : (
                <span className="details-gallery-placeholder">{activeFrame.label}</span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="sticky-bar">
        <div className="sticky-bar-inner">
          {hasShowtimes ? (
            <>
              <div className="sticky-bar-text">
                {fromPrice !== null && (
                  <>
                    <span className="sticky-caption">Giá vé</span>
                    <span className="price">Từ {formatPrice(fromPrice)}</span>
                  </>
                )}
              </div>
              <Link to={`/movies/${movie.id}/showtimes`} className="btn btn-primary btn-lg">
                Chọn suất chiếu
              </Link>
            </>
          ) : (
            // UC06 A2 - No showtimes: the message replaces the booking button.
            <p className="sticky-bar-text no-showtimes" role="status">
              <span aria-hidden="true">🗓</span> Chưa có suất chiếu cho phim này.
            </p>
          )}
        </div>
      </div>
    </>
  );
}
