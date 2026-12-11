import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { fetchMovies } from '../catalog/catalogApi.js';
import type { MovieSummary } from '../catalog/catalogApi.js';

type Variant = 'login' | 'register';

const SLIDE_MS = 5000;

const HEADLINE: Record<Variant, string> = {
  login: 'Đăng nhập để giữ ghế yêu thích',
  register: 'Tạo tài khoản, đặt vé trong 1 phút',
};

/** Poster half of the ticket, beside the Log In and Register forms (UC01, UC02); desktop only. */
function AuthShowcase({ variant }: { variant: Variant }) {
  const [movies, setMovies] = useState<MovieSummary[]>([]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let active = true;
    // Same movies as the featured banner of the home page. Decorative: on failure the panel
    // keeps its gradient and logo.
    fetchMovies('NOW_SHOWING', 1, 3).then(
      (page) => {
        if (active) setMovies(page.data);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (paused || movies.length <= 1) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % movies.length), SLIDE_MS);
    return () => window.clearInterval(timer);
  }, [paused, movies.length]);

  const movie = movies[index];

  return (
    <aside
      className="auth-showcase"
      aria-label="Phim đang chiếu nổi bật"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="auth-showcase-poster">
        {movies.length > 0 ? (
          movies.map((item, i) => (
            <div
              key={item.id}
              className={`auth-showcase-slide${i === index ? ' is-active' : ''}`}
              aria-hidden={i !== index}
            >
              <MoviePoster src={item.posterUrl} title={item.title} eager />
            </div>
          ))
        ) : (
          <p className="auth-showcase-logo" translate="no">
            CineHub
          </p>
        )}
        <div className="auth-showcase-caption">
          <h2 className="auth-showcase-title">{HEADLINE[variant]}</h2>
          {movie && (
            <div className="auth-showcase-info">
              <p className="auth-showcase-movie">{movie.title}</p>
              <p className="auth-showcase-meta">
                {[`${movie.durationMin} phút`, movie.genres.join(', ')].filter(Boolean).join(' · ')}
              </p>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

export function AuthLayout({ variant, children }: { variant: Variant; children: ReactNode }) {
  return (
    <div className="auth-split">
      <AuthShowcase variant={variant} />
      <div className="auth-split-form">{children}</div>
    </div>
  );
}
