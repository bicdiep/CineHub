import { Link } from '../../../app/Link.js';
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
}

/**
 * design_rules.md §4 / §7.2: poster, title, genre, running time and the actions
 * "Chi tiết" and "Đặt vé" (Đặt vé only for a Now Showing movie, UC06 A2).
 */
export function MovieCard({ movie }: { movie: MovieCardData }) {
  const detailsPath = `/movies/${movie.id}`;
  const comingSoon = movie.group === 'COMING_SOON';
  return (
    <article className="movie-card">
      <Link to={detailsPath} className="movie-card-poster" tabIndex={-1} ariaHidden>
        <MoviePoster src={movie.posterUrl} title={movie.title} />
        {comingSoon && <span className="badge badge-soon">Sắp chiếu</span>}
      </Link>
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
    </article>
  );
}
