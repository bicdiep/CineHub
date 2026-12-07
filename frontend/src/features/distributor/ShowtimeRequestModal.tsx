import { useEffect, useState } from 'react';
import {
  createShowtimeRequest,
  extractDistributorErrorMessage,
  isSessionExpiredError,
} from './distributorApi.js';
import type { DistributorMovie, ShowtimeRequestItem } from './distributorApi.js';

const PRESET_TIMES = ['09:30', '12:00', '14:30', '17:00', '19:30', '21:30'];

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface ShowtimeRequestModalProps {
  approvedMovies: DistributorMovie[];
  initialMovieId?: string;
  onClose: () => void;
  onCreated: (request: ShowtimeRequestItem) => void;
  onSessionExpired: () => void;
}

export function ShowtimeRequestModal({
  approvedMovies,
  initialMovieId,
  onClose,
  onCreated,
  onSessionExpired,
}: ShowtimeRequestModalProps) {
  const defaultDate = todayIsoDate();
  const [movieId, setMovieId] = useState(
    () => initialMovieId || approvedMovies[0]?.id || '',
  );
  const [startDate, setStartDate] = useState(defaultDate);
  const [endDate, setEndDate] = useState(defaultDate);
  const [preferredTimes, setPreferredTimes] = useState<string[]>(['18:00', '20:30']);
  const [customTime, setCustomTime] = useState('');
  const [screeningsPerDay, setScreeningsPerDay] = useState('4');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const togglePresetTime = (time: string) => {
    setPreferredTimes((prev) =>
      prev.includes(time) ? prev.filter((item) => item !== time) : [...prev, time].sort(),
    );
  };

  const addCustomTime = () => {
    const trimmed = customTime.trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) {
      setError('Vui lòng nhập khung giờ hợp lệ theo định dạng HH:mm (ví dụ 18:30).');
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
      onCreated(result.request);
    } catch (err: unknown) {
      if (isSessionExpiredError(err)) {
        onSessionExpired();
        return;
      }
      setError(
        extractDistributorErrorMessage(err, 'Không thể gửi yêu cầu suất chiếu. Vui lòng thử lại.'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="distributor-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="distributor-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="showtime-request-modal-title"
      >
        <div className="distributor-modal-header">
          <h2 id="showtime-request-modal-title">Xin suất chiếu cho phim đã duyệt</h2>
          <button
            type="button"
            className="distributor-modal-close"
            onClick={onClose}
            disabled={submitting}
            aria-label="Đóng hộp thoại xin suất chiếu"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path
                d="M18 6 6 18M6 6l12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <form className="distributor-modal-form" onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="distributor-error-box" role="alert">
              <span aria-hidden="true">(!) </span>
              {error}
            </div>
          )}

          <div className="distributor-field">
            <label htmlFor="sr-movie">Phim đã duyệt</label>
            <select
              id="sr-movie"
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

          <div className="distributor-field-row">
            <div className="distributor-field">
              <label htmlFor="sr-start-date">Từ ngày</label>
              <input
                id="sr-start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                disabled={submitting}
                required
              />
            </div>
            <div className="distributor-field">
              <label htmlFor="sr-end-date">Đến ngày</label>
              <input
                id="sr-end-date"
                type="date"
                value={endDate}
                min={startDate}
                onChange={(e) => setEndDate(e.target.value)}
                disabled={submitting}
                required
              />
            </div>
          </div>

          <div className="distributor-field">
            <label htmlFor="sr-per-day">Số suất chiếu mỗi ngày</label>
            <input
              id="sr-per-day"
              type="number"
              min={1}
              max={20}
              step={1}
              value={screeningsPerDay}
              onChange={(e) => setScreeningsPerDay(e.target.value)}
              disabled={submitting}
              required
            />
          </div>

          <div className="distributor-field">
            <span className="distributor-field-label">Khung giờ mong muốn</span>
            <div className="sr-time-chips" role="group" aria-label="Chọn nhanh khung giờ">
              {Array.from(new Set([...PRESET_TIMES, ...preferredTimes]))
                .sort()
                .map((slot) => {
                  const selected = preferredTimes.includes(slot);
                  return (
                    <button
                      key={slot}
                      type="button"
                      className={`sr-time-chip ${selected ? 'is-selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => togglePresetTime(slot)}
                      disabled={submitting}
                    >
                      {slot}
                    </button>
                  );
                })}
            </div>
            <div className="sr-custom-time-row">
              <label htmlFor="sr-custom-time" className="sr-only">
                Thêm khung giờ tùy chỉnh (HH:mm)
              </label>
              <input
                id="sr-custom-time"
                type="time"
                value={customTime}
                onChange={(e) => setCustomTime(e.target.value)}
                disabled={submitting}
              />
              <button
                type="button"
                className="btn btn-outline sr-add-time-btn"
                onClick={addCustomTime}
                disabled={submitting || !customTime}
              >
                Thêm giờ
              </button>
            </div>
          </div>

          <div className="distributor-field">
            <label htmlFor="sr-notes">Ghi chú cho Quản trị viên (không bắt buộc)</label>
            <textarea
              id="sr-notes"
              rows={3}
              maxLength={1000}
              placeholder="Ví dụ: Ưu tiên phòng chiếu lớn hoặc suất tối cuối tuần…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div className="distributor-modal-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={onClose}
              disabled={submitting}
            >
              Hủy
            </button>
            <button type="submit" className="portal-submit-btn" disabled={submitting}>
              {submitting ? 'Đang gửi…' : 'Gửi yêu cầu suất chiếu'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
