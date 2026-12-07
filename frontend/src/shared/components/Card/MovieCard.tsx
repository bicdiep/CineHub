import { useEffect, useState } from 'react';
import { Link } from '../../../app/Link.js';
import { apiRequest } from '../../api/http.js';
import { formatDate, formatDuration } from '../../utils/format.js';
import { MoviePoster } from './MoviePoster.js';

export interface MovieCardData {
  id: string;
  title: string;
  durationMin: number;
  releaseDate: string;
  posterUrl: string | null;
  genres: string[];
  group: 'NOW_SHOWING' | 'COMING_SOON';
  trailerUrl?: string | null;
}

function toYouTubeEmbedUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes('youtu.be')) {
      const id = parsed.pathname.replace('/', '').trim();
      return id ? `https://www.youtube.com/embed/${id}?autoplay=1` : null;
    }
    if (parsed.hostname.includes('youtube.com')) {
      const v = parsed.searchParams.get('v');
      if (v) return `https://www.youtube.com/embed/${v}?autoplay=1`;
      if (parsed.pathname.startsWith('/embed/')) return url;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * design_rules.md §4 / §7.2: poster, title, genre, running time and the actions
 * "Chi tiết" and "Đặt vé" (Đặt vé only for a Now Showing movie, UC06 A2).
 * Hovering or focusing the poster reveals quick "Đặt vé" & "Trailer" actions.
 */
export function MovieCard({ movie }: { movie: MovieCardData }) {
  const detailsPath = `/movies/${movie.id}`;
  const comingSoon = movie.group === 'COMING_SOON';
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [trailerLoading, setTrailerLoading] = useState(false);
  const [resolvedTrailer, setResolvedTrailer] = useState<string | null | undefined>(
    movie.trailerUrl,
  );

  useEffect(() => {
    if (!trailerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTrailerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [trailerOpen]);

  async function handleOpenTrailer() {
    setTrailerOpen(true);
    if (resolvedTrailer !== undefined) return;
    setTrailerLoading(true);
    try {
      const res = await apiRequest<{ data: { trailerUrl?: string | null } }>(
        `/movies/${encodeURIComponent(movie.id)}`,
      );
      setResolvedTrailer(res.data.trailerUrl ?? null);
    } catch {
      setResolvedTrailer(null);
    } finally {
      setTrailerLoading(false);
    }
  }

  const embedUrl = resolvedTrailer ? toYouTubeEmbedUrl(resolvedTrailer) : null;

  return (
    <article className="movie-card">
      <div className="movie-card-poster">
        <Link to={detailsPath} className="movie-card-poster-link" tabIndex={-1} ariaHidden>
          <MoviePoster src={movie.posterUrl} title={movie.title} />
          {comingSoon && <span className="badge badge-soon">Sắp chiếu</span>}
        </Link>

        <div className="movie-poster-overlay">
          {!comingSoon && (
            <Link to={`${detailsPath}/showtimes`} className="poster-overlay-btn is-primary">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V9z" />
                <path d="M13 7v10" strokeDasharray="2 2" />
              </svg>
              <span>Đặt vé</span>
            </Link>
          )}
          <button
            type="button"
            className="poster-overlay-btn is-trailer"
            onClick={() => void handleOpenTrailer()}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M10 8.5l6 3.5-6 3.5V8.5z" />
            </svg>
            <span>Trailer</span>
          </button>
        </div>
      </div>

      <div className="movie-card-body">
        <h3 className="movie-card-title">
          <Link to={detailsPath}>{movie.title}</Link>
        </h3>
        <p className="movie-card-meta">{movie.genres.join(', ') || 'Chưa phân loại'}</p>
        <p className="movie-card-meta">
          {formatDuration(movie.durationMin)}
          {comingSoon && ` · Khởi chiếu ${formatDate(movie.releaseDate)}`}
        </p>
        <div className="movie-card-actions">
          <Link to={detailsPath} className="btn btn-outline btn-compact">
            Chi tiết
          </Link>
          {!comingSoon && (
            <Link to={`${detailsPath}/showtimes`} className="btn btn-primary btn-compact">
              Đặt vé
            </Link>
          )}
        </div>
      </div>

      {trailerOpen && (
        <div
          className="trailer-modal-backdrop"
          role="presentation"
          onClick={() => setTrailerOpen(false)}
        >
          <div
            className="trailer-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`trailer-title-${movie.id}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="trailer-modal-header">
              <h2 id={`trailer-title-${movie.id}`} className="trailer-modal-title">
                Trailer: {movie.title}
              </h2>
              <button
                type="button"
                className="trailer-modal-close"
                aria-label="Đóng trailer"
                onClick={() => setTrailerOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="trailer-modal-body">
              {trailerLoading ? (
                <p className="center-note" role="status">
                  Đang tải trailer…
                </p>
              ) : embedUrl ? (
                <div className="trailer-frame-wrap">
                  <iframe
                    src={embedUrl}
                    title={`Trailer ${movie.title}`}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                </div>
              ) : resolvedTrailer ? (
                <div className="trailer-fallback">
                  <p>Nhấn nút bên dưới để mở trailer phim trong cửa sổ mới.</p>
                  <a
                    href={resolvedTrailer}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary"
                  >
                    Xem trailer ngay
                  </a>
                </div>
              ) : (
                <div className="trailer-fallback" role="status">
                  <p>Trailer hiện chưa có sẵn cho phim này.</p>
                  <Link to={detailsPath} className="btn btn-outline">
                    Xem chi tiết phim
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
