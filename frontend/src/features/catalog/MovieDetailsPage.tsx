import { useState } from 'react';
import { Link } from '../../app/Link.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { formatDate, formatDuration, formatPrice } from '../../shared/utils/format.js';
import { formatsOf, lowestPrice } from './catalogApi.js';
import type { MovieDetails, Showtime } from './catalogApi.js';
import { LoadError } from './LoadError.js';
import { MovieUnavailable } from './MovieUnavailable.js';
import { useMovieWithShowtimes } from './useMovieWithShowtimes.js';

/** Screen 04 - Movie Details, step 1/5 (UC06 steps 1-3, A1-A3). */
export function MovieDetailsPage({ movieId }: { movieId: string }) {
  const { state, retry } = useMovieWithShowtimes(movieId);

  return (
    <div className="booking-page">
      <BackLink to="/" label="Danh sách phim" />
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
  const formats = formatsOf(showtimes);
  const fromPrice = lowestPrice(showtimes);
  const hasShowtimes = showtimes.length > 0;

  return (
    <>
      <article className="details">
        <div className="details-media">
          <MoviePoster src={movie.posterUrl} title={movie.title} className="details-poster" />
          {movie.trailerUrl ? (
            <a
              className="btn btn-primary trailer-btn"
              href={movie.trailerUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span aria-hidden="true">▶</span> Xem trailer
            </a>
          ) : (
            <button
              type="button"
              className="btn btn-outline trailer-btn"
              onClick={() => setTrailerMessage(true)}
            >
              <span aria-hidden="true">▶</span> Xem trailer
            </button>
          )}
          {trailerMessage && (
            // UC06 A3: the poster stays and a short message is shown.
            <p className="trailer-note" role="status">
              (!) Trailer hiện chưa thể phát. Các thông tin khác của phim vẫn hiển thị đầy đủ.
            </p>
          )}
        </div>

        <div className="details-info">
          <h1 className="details-title">{movie.title}</h1>
          <p className="details-meta">
            {formatDuration(movie.durationMin)}
            {formats.length > 0 && ` · ${formats.join(' · ')}`}
          </p>
          <p className="details-meta">
            {movie.group === 'COMING_SOON' ? 'Khởi chiếu' : 'Ngày phát hành'}:{' '}
            {formatDate(movie.releaseDate)}
          </p>
          {movie.genres.length > 0 && (
            <ul className="tag-list" aria-label="Thể loại">
              {movie.genres.map((genre) => (
                <li key={genre} className="tag">
                  {genre}
                </li>
              ))}
            </ul>
          )}
          <section className="synopsis" aria-labelledby="synopsis-title">
            <h2 id="synopsis-title" className="section-title">
              Nội dung
            </h2>
            <p>{movie.synopsis}</p>
          </section>
        </div>
      </article>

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
