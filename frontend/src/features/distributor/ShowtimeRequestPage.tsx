import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { Button } from '../../shared/components/Button/Button.js';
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

const DEFAULT_TIME_SLOTS = ['09:30', '12:00', '14:30', '17:00', '18:00', '19:30', '20:30', '21:30'];

const vietnamDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function todayInVietnamDate(): string {
  const parts = vietnamDateFormatter.formatToParts(new Date());
  const get = (t: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

interface FieldErrors {
  movieId?: string;
  startDate?: string;
  endDate?: string;
  screeningsPerDay?: string;
  preferredTimes?: string;
  notes?: string;
}

function validateShowtimeFields(
  values: {
    movieId: string;
    startDate: string;
    endDate: string;
    screeningsPerDay: string;
    preferredTimes: string[];
    notes: string;
  },
  todayDate: string,
): FieldErrors {
  const errs: FieldErrors = {};
  if (!values.movieId) {
    errs.movieId = 'Vui lòng chọn phim đã được duyệt.';
  }
  if (!values.startDate) {
    errs.startDate = 'Vui lòng chọn ngày bắt đầu.';
  } else if (values.startDate < todayDate) {
    errs.startDate = 'Ngày bắt đầu không được ở trong quá khứ.';
  }
  if (!values.endDate) {
    errs.endDate = 'Vui lòng chọn ngày kết thúc.';
  } else if (values.startDate && values.endDate < values.startDate) {
    errs.endDate = 'Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.';
  }

  const perDay = Number(values.screeningsPerDay);
  if (!values.screeningsPerDay.trim() || !Number.isInteger(perDay) || perDay < 1 || perDay > 20) {
    errs.screeningsPerDay = 'Số suất chiếu mỗi ngày phải là số nguyên từ 1 đến 20.';
  } else if (values.preferredTimes.length > perDay) {
    errs.preferredTimes = `Số khung giờ mong muốn (${values.preferredTimes.length}) không được vượt quá số suất/ngày (${perDay}).`;
  }

  if (values.notes.length > 1000) {
    errs.notes = 'Ghi chú tối đa 1000 ký tự.';
  }
  return errs;
}

export function ShowtimeRequestPage() {
  const { session, clearSession } = useAuth();
  const status = session?.distributorStatus;
  const isActiveDistributor = status === 'ACTIVE';

  const [approvedMovies, setApprovedMovies] = useState<DistributorMovie[]>([]);
  const [loading, setLoading] = useState(isActiveDistributor);
  const [loadError, setLoadError] = useState('');

  const todayDate = todayInVietnamDate();
  const [movieId, setMovieId] = useState('');
  const [startDate, setStartDate] = useState(todayDate);
  const [endDate, setEndDate] = useState(todayDate);
  const [availableTimes, setAvailableTimes] = useState<string[]>(DEFAULT_TIME_SLOTS);
  const [preferredTimes, setPreferredTimes] = useState<string[]>([]);
  const [customTime, setCustomTime] = useState('');
  const [screeningsPerDay, setScreeningsPerDay] = useState('4');
  const [notes, setNotes] = useState('');
  const [toastMessage, setToastMessage] = useState('');
  const [toastVariant, setToastVariant] = useState<'error' | 'warning'>('error');
  const [submitting, setSubmitting] = useState(false);

  const backPath =
    new URLSearchParams(window.location.search).get('from') === 'requests'
      ? '/distributor?tab=requests'
      : '/distributor';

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
        setLoadError(extractDistributorErrorMessage(err, 'Không thể tải danh sách phim đã duyệt.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isActiveDistributor, clearSession]);

  const fieldErrors = useMemo(
    () =>
      validateShowtimeFields(
        {
          movieId,
          startDate,
          endDate,
          screeningsPerDay,
          preferredTimes,
          notes,
        },
        todayDate,
      ),
    [movieId, startDate, endDate, screeningsPerDay, preferredTimes, notes, todayDate],
  );
  const hasValidationErrors = Object.keys(fieldErrors).length > 0;

  const maxSlots = (() => {
    const parsed = Number(screeningsPerDay);
    return Number.isInteger(parsed) && parsed >= 1 ? Math.min(20, parsed) : 1;
  })();
  const reachedMaxSlots = preferredTimes.length >= maxSlots;

  const showNotice = (message: string, variant: 'error' | 'warning' = 'error') => {
    setToastVariant(variant);
    setToastMessage(message);
  };

  const handleStartDateChange = (nextStart: string) => {
    setStartDate(nextStart);
    if (!nextStart) {
      showNotice('Vui lòng chọn ngày bắt đầu.');
    } else if (nextStart < todayDate) {
      showNotice('Ngày bắt đầu không được ở trong quá khứ.');
    } else if (endDate && endDate < nextStart) {
      showNotice('Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.');
    } else if (toastMessage) {
      setToastMessage('');
    }
  };

  const handleEndDateChange = (nextEnd: string) => {
    setEndDate(nextEnd);
    if (!nextEnd) {
      showNotice('Vui lòng chọn ngày kết thúc.');
    } else if (startDate && nextEnd < startDate) {
      showNotice('Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.');
    } else if (toastMessage) {
      setToastMessage('');
    }
  };

  const handleScreeningsPerDayChange = (rawValue: string) => {
    setScreeningsPerDay(rawValue);
    const parsed = Number(rawValue);
    if (!rawValue.trim() || !Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
      showNotice('Số suất chiếu mỗi ngày phải là số nguyên từ 1 đến 20.');
      return;
    }
    if (preferredTimes.length > parsed) {
      setPreferredTimes((prev) => prev.slice(0, parsed));
      showNotice(
        `Đã tự động giới hạn khung giờ còn ${parsed} suất theo số suất/ngày mới.`,
        'warning',
      );
      return;
    }
    if (toastMessage) setToastMessage('');
  };

  const togglePresetTime = (time: string) => {
    if (preferredTimes.includes(time)) {
      if (toastMessage) setToastMessage('');
      setPreferredTimes((prev) => prev.filter((item) => item !== time));
      return;
    }
    if (preferredTimes.length >= maxSlots) {
      showNotice(
        `Số suất mỗi ngày là ${maxSlots}, bạn chỉ có thể chọn tối đa ${maxSlots} khung giờ.`,
      );
      return;
    }
    if (toastMessage) setToastMessage('');
    setPreferredTimes((prev) => (prev.includes(time) ? prev : [...prev, time].sort()));
  };

  const addCustomTime = () => {
    const trimmed = customTime.trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) {
      showNotice('Vui lòng nhập khung giờ hợp lệ theo định dạng HH:mm (ví dụ 18:30).');
      return;
    }
    setAvailableTimes((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed].sort()));
    if (!preferredTimes.includes(trimmed) && preferredTimes.length >= maxSlots) {
      showNotice(
        `Đã thêm khung giờ ${trimmed} vào danh sách. Số suất mỗi ngày là ${maxSlots}, hãy bỏ chọn 1 khung giờ khác nếu muốn chọn ${trimmed}.`,
        'warning',
      );
      setCustomTime('');
      return;
    }
    if (toastMessage) setToastMessage('');
    setPreferredTimes((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed].sort()));
    setCustomTime('');
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const firstError =
      fieldErrors.movieId ??
      fieldErrors.startDate ??
      fieldErrors.endDate ??
      fieldErrors.screeningsPerDay ??
      fieldErrors.preferredTimes ??
      fieldErrors.notes;
    if (firstError) {
      showNotice(firstError);
      return;
    }

    setSubmitting(true);
    try {
      const result = await createShowtimeRequest({
        movieId,
        preferredStartDate: startDate,
        preferredEndDate: endDate,
        preferredTimes,
        screeningsPerDay: Number(screeningsPerDay),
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
      showNotice(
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
          <Link to={backPath} className="back-link">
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
            <span>Cổng Nhà phát hành</span>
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
            <Button type="button" variant="outline" onClick={() => navigate(backPath)}>
              Quay lại Cổng Nhà phát hành
            </Button>
          </div>
        )}

        {!loading && !loadError && approvedMovies.length === 0 && (
          <div className="distributor-error-box">
            <p>
              Bạn chưa có phim nào ở trạng thái Đã duyệt để xin suất chiếu. Hãy gửi hồ sơ phim và
              chờ Quản trị viên phê duyệt trước.
            </p>
            <div className="distributor-empty-actions">
              <Button type="button" onClick={() => navigate('/distributor/movies/new')}>
                Gửi hồ sơ phim mới
              </Button>
              <Button type="button" variant="outline" onClick={() => navigate(backPath)}>
                Quay lại Cổng Nhà phát hành
              </Button>
            </div>
          </div>
        )}

        {!loading && !loadError && approvedMovies.length > 0 && (
          <form className="distributor-film-form" onSubmit={handleSubmit} noValidate>
            <div className="distributor-fields-col">
              <div className="field">
                <label htmlFor={movieSelectId}>Phim đã duyệt</label>
                <select
                  id={movieSelectId}
                  className={`distributor-select ${fieldErrors.movieId ? 'is-invalid' : ''}`}
                  value={movieId}
                  onChange={(e) => setMovieId(e.target.value)}
                  disabled={submitting}
                  aria-invalid={Boolean(fieldErrors.movieId)}
                  required
                >
                  {approvedMovies.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title} ({m.durationMin} phút)
                    </option>
                  ))}
                </select>
                {fieldErrors.movieId && (
                  <p className="field-error" role="alert">
                    <span aria-hidden="true">(!) </span>
                    {fieldErrors.movieId}
                  </p>
                )}
              </div>

              <div className="sr-schedule-row">
                <div className="field">
                  <label htmlFor={startDateId}>Từ ngày</label>
                  <input
                    id={startDateId}
                    className={`distributor-select ${fieldErrors.startDate ? 'is-invalid' : ''}`}
                    type="date"
                    value={startDate}
                    min={todayDate}
                    onChange={(e) => handleStartDateChange(e.target.value)}
                    disabled={submitting}
                    aria-invalid={Boolean(fieldErrors.startDate)}
                    aria-describedby={fieldErrors.startDate ? `${startDateId}-err` : undefined}
                    required
                  />
                  {fieldErrors.startDate && (
                    <p id={`${startDateId}-err`} className="field-error" role="alert">
                      <span aria-hidden="true">(!) </span>
                      {fieldErrors.startDate}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor={endDateId}>Đến ngày</label>
                  <input
                    id={endDateId}
                    className={`distributor-select ${fieldErrors.endDate ? 'is-invalid' : ''}`}
                    type="date"
                    value={endDate}
                    min={startDate || todayDate}
                    onChange={(e) => handleEndDateChange(e.target.value)}
                    disabled={submitting}
                    aria-invalid={Boolean(fieldErrors.endDate)}
                    aria-describedby={fieldErrors.endDate ? `${endDateId}-err` : undefined}
                    required
                  />
                  {fieldErrors.endDate && (
                    <p id={`${endDateId}-err`} className="field-error" role="alert">
                      <span aria-hidden="true">(!) </span>
                      {fieldErrors.endDate}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor={perDayId}>Số suất / ngày</label>
                  <input
                    id={perDayId}
                    className={`distributor-select ${fieldErrors.screeningsPerDay ? 'is-invalid' : ''}`}
                    type="number"
                    min={1}
                    max={20}
                    step={1}
                    value={screeningsPerDay}
                    onChange={(e) => handleScreeningsPerDayChange(e.target.value)}
                    disabled={submitting}
                    aria-invalid={Boolean(fieldErrors.screeningsPerDay)}
                    aria-describedby={fieldErrors.screeningsPerDay ? `${perDayId}-err` : undefined}
                    required
                  />
                  {fieldErrors.screeningsPerDay && (
                    <p id={`${perDayId}-err`} className="field-error" role="alert">
                      <span aria-hidden="true">(!) </span>
                      {fieldErrors.screeningsPerDay}
                    </p>
                  )}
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
                  {availableTimes.map((slot) => {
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
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCustomTime();
                      }
                    }}
                    disabled={submitting}
                  />
                  <button
                    type="button"
                    className="sr-add-time-btn"
                    onClick={addCustomTime}
                    disabled={submitting || !customTime}
                  >
                    + Thêm giờ
                  </button>
                </div>
                {fieldErrors.preferredTimes && (
                  <p className="field-error" role="alert">
                    <span aria-hidden="true">(!) </span>
                    {fieldErrors.preferredTimes}
                  </p>
                )}
              </div>

              <div className="field">
                <label htmlFor={notesId}>
                  Ghi chú cho Quản trị viên (không bắt buộc){' '}
                  <span className="sr-slot-counter sr-tabular">({notes.length}/1000)</span>
                </label>
                <textarea
                  id={notesId}
                  className={`distributor-textarea ${fieldErrors.notes ? 'is-invalid' : ''}`}
                  rows={3}
                  maxLength={1000}
                  placeholder="Ví dụ: Ưu tiên phòng chiếu lớn hoặc suất tối cuối tuần…"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  disabled={submitting}
                  aria-invalid={Boolean(fieldErrors.notes)}
                />
                {fieldErrors.notes && (
                  <p className="field-error" role="alert">
                    <span aria-hidden="true">(!) </span>
                    {fieldErrors.notes}
                  </p>
                )}
              </div>
            </div>

            <div className="distributor-form-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => navigate(backPath)}
                disabled={submitting}
              >
                Hủy
              </Button>
              <Button type="submit" variant="primary" disabled={submitting || hasValidationErrors}>
                {submitting ? 'Đang gửi…' : 'Gửi yêu cầu suất chiếu'}
              </Button>
            </div>
          </form>
        )}
      </div>

      {toastMessage && (
        <Toast
          variant={toastVariant}
          message={toastMessage}
          onDismiss={() => setToastMessage('')}
        />
      )}
    </section>
  );
}
