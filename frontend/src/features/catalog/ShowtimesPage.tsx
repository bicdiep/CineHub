import { useMemo, useState } from 'react';
import { navigate } from '../../app/router.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonRows,
} from '../../shared/components/Skeleton/Skeleton.js';
import { StepIndicator } from '../../shared/components/StepIndicator/StepIndicator.js';
import {
  formatDate,
  formatDayMonth,
  formatDuration,
  formatPrice,
  formatWeekday,
  roomLabel,
} from '../../shared/utils/format.js';
import { useAuth } from '../auth/AuthContext.js';
import { seatSelectionPath } from '../booking/bookingPaths.js';
import { formatsOf, lowestPrice } from './catalogApi.js';
import type { MovieDetails, ScreenType, Showtime } from './catalogApi.js';
import { LoadError } from './LoadError.js';
import { BackLink } from './MovieDetailsPage.js';
import { MovieUnavailable } from './MovieUnavailable.js';
import { useMovieWithShowtimes } from './useMovieWithShowtimes.js';

/** Screen 05 - Choose Date and Showtime, step 2/5 (UC06 steps 4-6, A2, A4). */
export function ShowtimesPage({ movieId }: { movieId: string }) {
  const { state, retry } = useMovieWithShowtimes(movieId);
  return (
    <div className="booking-page">
      <BackLink to={`/movies/${movieId}`} label="Chi tiết phim" />
      <StepIndicator current={2} />
      {state.status === 'loading' && (
        <SkeletonRegion label="Đang tải suất chiếu…">
          <SkeletonBlock height="2rem" width="60%" className="skeleton-gap" />
          <SkeletonRows rows={4} height="3.5rem" />
        </SkeletonRegion>
      )}
      {state.status === 'error' && (
        <LoadError message="Không thể tải danh sách suất chiếu." onRetry={retry} />
      )}
      {state.status === 'not-found' && <MovieUnavailable />}
      {state.status === 'ready' && (
        <ShowtimePicker movie={state.movie} showtimes={state.showtimes} />
      )}
    </div>
  );
}

function ShowtimePicker({ movie, showtimes }: { movie: MovieDetails; showtimes: Showtime[] }) {
  const { session } = useAuth();
  // UC06 step 4: the showtimes are displayed at once, starting with the first date that has
  // showtimes; the customer can then pick another date (step 5).
  const [date, setDate] = useState<string | null>(() => showtimes[0]?.date ?? null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // UC06 step 4: grouped by date (the server already returns them in start order).
  const dates = useMemo(() => [...new Set(showtimes.map((s) => s.date))], [showtimes]);
  const ofDate = showtimes.filter((s) => s.date === date);
  const byFormat = new Map<ScreenType, Showtime[]>();
  for (const s of ofDate)
    byFormat.set(s.room.screenType, [...(byFormat.get(s.room.screenType) ?? []), s]);
  const selected = showtimes.find((s) => s.id === selectedId) ?? null;
  const canBook = !session || session.role === 'CUSTOMER';

  function chooseSeats() {
    if (!selected) return;
    const target = seatSelectionPath(selected.id);
    // UC06 A4: a guest is sent to log in, then the booking continues.
    navigate(session ? target : `/login?next=${encodeURIComponent(target)}`);
  }

  return (
    <>
      <section className="movie-strip" aria-label="Phim đã chọn">
        <MoviePoster src={movie.posterUrl} title={movie.title} className="movie-strip-poster" />
        <div className="movie-strip-info">
          <p className="movie-strip-title">{movie.title}</p>
          <p className="details-meta">
            {formatDuration(movie.durationMin)}
            {formatsOf(showtimes).length > 0 && ` · ${formatsOf(showtimes).join(' · ')}`}
          </p>
        </div>
      </section>

      {showtimes.length === 0 ? (
        // UC06 A2 - No showtimes.
        <div className="empty-state" role="status">
          <span className="empty-icon" aria-hidden="true">
            🗓
          </span>
          <p>Chưa có suất chiếu cho phim này.</p>
        </div>
      ) : (
        <div className="showtimes-panel">
          <h2 className="section-title" id="date-title">
            {date ? `Ngày ${formatDate(date)}` : 'Chọn ngày'}
          </h2>
          <div className="date-strip" role="group" aria-labelledby="date-title">
            {dates.map((d) => (
              <button
                key={d}
                type="button"
                className={`date-pill${d === date ? ' is-active' : ''}`}
                aria-pressed={d === date}
                aria-label={`${formatWeekday(d)}, ${formatDate(d)}`}
                onClick={() => {
                  setDate(d);
                  setSelectedId(null);
                }}
              >
                <span className="date-pill-weekday">{formatWeekday(d)}</span>
                <span className="date-pill-day">{formatDayMonth(d)}</span>
              </button>
            ))}
          </div>

          {!date && (
            <div className="empty-state">
              <span className="empty-icon" aria-hidden="true">
                🗓
              </span>
              <p>Chọn ngày để xem suất chiếu</p>
            </div>
          )}

          {[...byFormat.entries()].map(([format, list]) => (
            <section key={format} className="format-group" aria-label={`Suất chiếu ${format}`}>
              <h3 className="format-title">{format}</h3>
              <ul className="showtime-grid">
                {list.map((s) => {
                  const soldOut = s.availableSeats === 0;
                  // "Từ" is the lowest price of the showtime, whatever the order of the types.
                  const from = lowestPrice([s]);
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        className={`showtime-chip${s.id === selectedId ? ' is-active' : ''}`}
                        aria-pressed={s.id === selectedId}
                        disabled={soldOut}
                        aria-disabled={soldOut || undefined}
                        onClick={() => setSelectedId(s.id)}
                      >
                        <span className="showtime-time">{s.time}</span>
                        <span className="showtime-meta">{roomLabel(s.room.name)}</span>
                        {from !== null && (
                          <span className="showtime-meta">Từ {formatPrice(from)}</span>
                        )}
                        <span className="showtime-meta">
                          {soldOut ? '✕ Hết ghế' : `${s.availableSeats} ghế trống`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {showtimes.length > 0 && (
        <div className="sticky-bar">
          <div className="sticky-bar-inner">
            <div className="sticky-bar-text" aria-live="polite">
              {selected ? (
                <>
                  <span className="sticky-caption">Suất đã chọn</span>
                  <strong>
                    {selected.time} · {formatDate(selected.date)} · {roomLabel(selected.room.name)}
                  </strong>
                </>
              ) : (
                <>
                  <strong>Chưa chọn suất chiếu</strong>
                  <span className="sticky-caption">Chọn một giờ chiếu để tiếp tục</span>
                </>
              )}
              {!canBook && (
                <span className="sticky-caption">
                  (!) Chỉ tài khoản khách hàng mới có thể đặt vé.
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={!selected || !canBook}
              aria-disabled={!selected || !canBook || undefined}
              onClick={chooseSeats}
            >
              Chọn ghế
            </button>
          </div>
        </div>
      )}
    </>
  );
}
