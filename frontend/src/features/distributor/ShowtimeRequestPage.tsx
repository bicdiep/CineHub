import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
import { MoviePoster } from '../../shared/components/Card/MoviePoster.js';
import { Toast } from '../../shared/components/Toast/Toast.js';
import { useAuth } from '../auth/AuthContext.js';
import { DistributorStatusNotice } from '../auth/StatusNotice.js';
import {
  createShowtimeRequest,
  extractDistributorErrorMessage,
  fetchOwnMovies,
  isSessionExpiredError,
} from './distributorApi.js';
import type { DistributorMovie } from './distributorApi.js';

const PRESET_TIMES = ['09:30', '12:00', '14:30', '17:00', '19:30', '21:30'];

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function ShowtimeRequestPage() {
  const { session, clearSession } = useAuth();
  const status = session?.distributorStatus;
  const isActiveDistributor = status === 'ACTIVE';

  const [approvedMovies, setApprovedMovies] = useState<DistributorMovie[]>([]);
  const [loading, setLoading] = useState(isActiveDistributor);
  const [loadError, setLoadError] = useState('');

  const defaultDate = todayIsoDate();
  const [movieId, setMovieId] = useState('');
  const [startDate, setStartDate] = useState(defaultDate);
  const [endDate, setEndDate] = useState(defaultDate);
  const [preferredTimes, setPreferredTimes] = useState<string[]>(['18:00', '20:30']);
  const [customTime, setCustomTime] = useState('');
  const [screeningsPerDay, setScreeningsPerDay] = useState('4');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const movieSelectId = useId();
  const startDateId = useId();
  const endDateId = useId();
  const perDayId = useId();
  const customTimeId = useId();
  const notesId = useId();

  useEffect(() => {
    if (!isActiveDistributor) return;
    let active = true;
    const requestedMovieId = new URLSearchParams(window.location.search).get('movieId');

    fetchOwnMovies()
      .then((items) => {
        if (!active) return;
        const approved = items.filter((m) => m.status === 'APPROVED');
        setApprovedMovies(approved);
        if (approved.length > 0) {
          const matched = requestedMovieId
            ? approved.find((m) => m.id === requestedMovieId)
            : undefined;
          setMovieId(matched ? matched.id : approved[0]!.id);
        }
        setLoadError('');
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(err)) {
          clearSession();
          navigate(
            `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
            true,
          );
          return;
        }
        setLoadError(
          extractDistributorErrorMessage(err, 'Không thể tải danh sách phim đã duyệt.'),
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isActiveDistributor, clearSession]);

  const selectedMovie = useMemo(
    () => approvedMovies.find((m) => m.id === movieId) ?? null,
    [approvedMovies, movieId],
  );

  const maxSlots = (() => {
    const parsed = Number(screeningsPerDay);
    return Number.isInteger(parsed) && parsed >= 1 ? Math.min(20, parsed) : 1;
  })();
  const reachedMaxSlots = preferredTimes.length >= maxSlots;

  const handleScreeningsPerDayChange = (rawValue: string) => {
    setScreeningsPerDay(rawValue);
    const parsed = Number(rawValue);
    if (Number.isInteger(parsed) && parsed >= 1) {
      const capped = Math.min(20, parsed);
      setPreferredTimes((prev) => (prev.length > capped ? prev.slice(0, capped) : prev));
    }
  };

  const togglePresetTime = (time: string) => {
    setPreferredTimes((prev) => {
      if (prev.includes(time)) {
        return prev.filter((item) => item !== time);
      }
      if (prev.length >= maxSlots) {
        setError(
          `Số suất mỗi ngày là ${maxSlots}, bạn chỉ có thể chọn tối đa ${maxSlots} khung giờ.`,
        );
        return prev;
      }
      setError('');
      return [...prev, time].sort();
    });
  };

  const addCustomTime = () => {
    const trimmed = customTime.trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) {
      setError('Vui lòng nhập khung giờ hợp lệ theo định dạng HH:mm (ví dụ 18:30).');
      return;
    }
    if (!preferredTimes.includes(trimmed) && preferredTimes.length >= maxSlots) {
      setError(
        `Số suất mỗi ngày là ${maxSlots}, bạn chỉ có thể chọn tối đa ${maxSlots} khung giờ.`,
      );
      return;
    }
    setError('');
    setPreferredTimes((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed].sort()));
    setCustomTime('');
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');

    if (!movieId) {
      setError('Vui lòng chọn phim đã được duyệt.');
      return;
    }
    if (!startDate || !endDate) {
      setError('Vui lòng chọn đầy đủ ngày bắt đầu và ngày kết thúc.');
      return;
    }
    if (endDate < startDate) {
      setError('Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.');
      return;
    }
    const perDay = Number(screeningsPerDay);
    if (!Number.isInteger(perDay) || perDay < 1 || perDay > 20) {
      setError('Số suất chiếu mỗi ngày phải là số nguyên từ 1 đến 20.');
      return;
    }
    if (preferredTimes.length > perDay) {
      setError(
        `Số khung giờ mong muốn (${preferredTimes.length}) không được vượt quá số suất/ngày (${perDay}).`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const result = await createShowtimeRequest({
        movieId,
        preferredStartDate: startDate,
        preferredEndDate: endDate,
        preferredTimes,
        screeningsPerDay: perDay,
        notes: notes.trim() || null,
      });
      navigate(
        `/distributor?requested=1&title=${encodeURIComponent(result.request.movieTitle)}`,
        true,
      );
    } catch (err: unknown) {
      if (isSessionExpiredError(err)) {
        clearSession();
        navigate(
          `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
          true,
        );
        return;
      }
      setError(
        extractDistributorErrorMessage(err, 'Không thể gửi yêu cầu suất chiếu. Vui lòng thử lại.'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (status && status !== 'ACTIVE') {
    return (
      <section className="distributor-shell" aria-label="Biểu mẫu xin suất chiếu">
        <DistributorStatusNotice status={status} />
      </section>
    );
  }

  return (
    <section className="distributor-shell" aria-label="Biểu mẫu xin suất chiếu">
      <div className="distributor-card">
        <header className="distributor-form-header">
          <Link to="/distributor" className="back-link">
            <svg
              className="back-link-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span>Cổng Nhà phân phối</span>
          </Link>
          <h1 className="page-title">Xin suất chiếu</h1>
          <p className="page-tagline">
            Chọn phim đã được duyệt, đề xuất khoảng ngày, khung giờ và số suất mỗi ngày để gửi Quản
            trị viên xếp lịch.
          </p>
        </header>

        {loading && (
          <p className="center-note" role="status">
            Đang tải dữ liệu…
          </p>
        )}

        {!loading && loadError && (
          <div className="distributor-error-box" role="alert">
            <p>
              <span aria-hidden="true">(!) </span>
              {loadError}
            </p>
            <Button type="button" variant="outline" onClick={() => navigate('/distributor')}>
              Quay lại Cổng Nhà phân phối
            </Button>
          </div>
        )}

        {!loading && !loadError && approvedMovies.length === 0 && (
          <div className="distributor-error-box">
            <p>
              Bạn chưa có phim nào ở trạng thái Đã duyệt (Approved) để xin suất chiếu. Hãy gửi hồ
              sơ phim và chờ Quản trị viên phê duyệt trước.
            </p>
            <Button type="button" variant="outline" onClick={() => navigate('/distributor')}>
              Quay lại Cổng Nhà phân phối
            </Button>
          </div>
        )}

        {!loading && !loadError && approvedMovies.length > 0 && (
          <form className="distributor-film-form" onSubmit={handleSubmit} noValidate>
            {error && (
              <div className="distributor-error-box" role="alert">
                <span aria-hidden="true">(!) </span>
                {error}
              </div>
            )}

            <div className="distributor-form-grid">
              <div className="distributor-poster-col">
                {selectedMovie && (
                  <div className="sr-movie-preview">
                    <MoviePoster
                      src={selectedMovie.posterUrl}
                      title={selectedMovie.title}
                      className="sr-movie-preview-img"
                    />
                    <div className="sr-movie-preview-meta">
                      <strong>{selectedMovie.title}</strong>
                      <span>
                        {selectedMovie.durationMin} phút / {selectedMovie.ageRating}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="distributor-fields-col">
                <div className="field">
                  <label htmlFor={movieSelectId}>Phim đã duyệt</label>
                  <select
                    id={movieSelectId}
                    className="distributor-select"
                    value={movieId}
                    onChange={(e) => setMovieId(e.target.value)}
                    disabled={submitting}
                    required
                  >
                    {approvedMovies.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title} ({m.durationMin} phút)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sr-schedule-row">
                  <div className="field">
                    <label htmlFor={startDateId}>Từ ngày</label>
                    <input
                      id={startDateId}
                      className="distributor-select"
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      disabled={submitting}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={endDateId}>Đến ngày</label>
                    <input
                      id={endDateId}
                      className="distributor-select"
                      type="date"
                      value={endDate}
                      min={startDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      disabled={submitting}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={perDayId}>Số suất / ngày</label>
                    <input
                      id={perDayId}
                      className="distributor-select"
                      type="number"
                      min={1}
                      max={20}
                      step={1}
                      value={screeningsPerDay}
                      onChange={(e) => handleScreeningsPerDayChange(e.target.value)}
                      disabled={submitting}
                      required
                    />
                  </div>
                </div>

                <div className="field">
                  <span className="field-label">
                    Khung giờ mong muốn{' '}
                    <span className="sr-slot-counter sr-tabular">
                      (đã chọn {preferredTimes.length}/{maxSlots})
                    </span>
                  </span>
                  <div className="sr-time-grid" role="group" aria-label="Chọn nhanh khung giờ">
                    {Array.from(new Set([...PRESET_TIMES, ...preferredTimes]))
                      .sort()
                      .map((slot) => {
                        const selected = preferredTimes.includes(slot);
                        const disabledSlot = submitting || (!selected && reachedMaxSlots);
                        return (
                          <button
                            key={slot}
                            type="button"
                            className={`sr-time-tile ${selected ? 'is-selected' : ''}`}
                            aria-pressed={selected}
                            onClick={() => togglePresetTime(slot)}
                            disabled={disabledSlot}
                          >
                            <span className="sr-time-check" aria-hidden="true">
                              {selected ? '✓' : ''}
                            </span>
                            <span>{slot}</span>
                          </button>
                        );
                      })}
                  </div>
                  <div className="sr-custom-time-row">
                    <label htmlFor={customTimeId} className="sr-only">
                      Thêm khung giờ tùy chỉnh (HH:mm)
                    </label>
                    <input
                      id={customTimeId}
                      className="distributor-select sr-custom-time-input"
                      type="time"
                      value={customTime}
                      onChange={(e) => setCustomTime(e.target.value)}
                      disabled={submitting || reachedMaxSlots}
                    />
                    <button
                      type="button"
                      className="sr-add-time-btn"
                      onClick={addCustomTime}
                      disabled={submitting || !customTime || reachedMaxSlots}
                    >
                      + Thêm giờ
                    </button>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor={notesId}>Ghi chú cho Quản trị viên (không bắt buộc)</label>
                  <textarea
                    id={notesId}
                    className="distributor-textarea"
                    rows={3}
                    maxLength={1000}
                    placeholder="Ví dụ: Ưu tiên phòng chiếu lớn hoặc suất tối cuối tuần…"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    disabled={submitting}
                  />
                </div>
              </div>
            </div>

            <div className="distributor-form-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => navigate('/distributor')}
                disabled={submitting}
              >
                Hủy
              </Button>
              <Button type="submit" variant="primary" disabled={submitting}>
                {submitting ? 'Đang gửi…' : 'Gửi yêu cầu suất chiếu'}
              </Button>
            </div>
          </form>
        )}
      </div>

      {error && <Toast variant="error" message={error} onDismiss={() => setError('')} />}
    </section>
  );
}
