import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../shared/api/http.js';
import { missingShowtimeVersionWarning, showtimeChangeWarning } from './showtimeChangeMessages.js';
import { ScheduleDateTimeInput } from './ScheduleDateTimeInput.js';
import { cancelShowtime, editShowtime, formatScheduleTime, getShowtime } from './schedulingApi.js';
import type { ConflictResult, Overview, ShowtimeDetail } from './schedulingApi.js';

export function ShowtimeChangeForm({
  id,
  mode,
  overview,
  onClose,
  onSaved,
  onError,
  onRefresh,
}: {
  id: string;
  mode: 'edit' | 'cancel';
  overview: Overview;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (error: unknown, fallback: string) => void;
  onRefresh: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [detail, setDetail] = useState<ShowtimeDetail | null>(null);
  const [movieId, setMovieId] = useState(''),
    [roomId, setRoomId] = useState('');
  const [date, setDate] = useState(''),
    [time, setTime] = useState('');
  const [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState(''),
    [conflict, setConflict] = useState<ConflictResult | null>(null);
  useEffect(() => {
    heading.current?.focus();
    let cancelled = false;
    getShowtime(id)
      .then((value) => {
        if (cancelled) return;
        setDetail(value);
        setMovieId(value.showtime.movieId);
        setRoomId(value.showtime.roomId);
        setDate(value.showtime.startTime.slice(0, 10));
        setTime(value.showtime.startTime.slice(11, 16));
      })
      .catch((error) => {
        if (!cancelled) {
          setWarning('Không tải được suất chiếu. Vui lòng thử lại.');
          onError(error, 'Không tải được suất chiếu. Vui lòng thử lại.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id, onError]);

  async function save() {
    if (!detail?.showtime.version) {
      setWarning(missingShowtimeVersionWarning);
      return;
    }
    setBusy(true);
    setWarning('');
    setConflict(null);
    try {
      if (mode === 'cancel') await cancelShowtime(id, reason.trim(), detail.showtime.version);
      else
        await editShowtime(id, {
          movieId,
          roomId,
          startTime: `${date}T${time}:00+07:00`,
          expectedVersion: detail.showtime.version,
        });
      onSaved(
        mode === 'edit'
          ? `Đã cập nhật suất chiếu #${id}.`
          : `Đã hủy suất chiếu #${id}. Lịch sử được giữ lại.`,
      );
    } catch (error) {
      if (error instanceof ApiError) {
        const details = error.details ?? {};
        if (error.code === 'SHOWTIME_EDIT_REJECTED')
          setConflict((details.result as ConflictResult | undefined) ?? null);
        if (['SHOWTIME_CHANGED', 'SHOWTIME_STARTED', 'SHOWTIME_HAS_SEATS'].includes(error.code)) {
          setWarning(showtimeChangeWarning(error.code, details));
          // Invalidate the open draft. A new click on Edit must load current data and a fresh version.
          setDetail(null);
          onRefresh();
        }
      }
      onError(error, 'Chưa nhận được kết quả. Hãy tải lại lịch trước khi gửi lại.');
    } finally {
      setBusy(false);
    }
  }
  const duration = overview.movies.find((movie) => movie.id === movieId)?.durationMin;
  const start = Date.parse(`${date}T${time}:00+07:00`);
  return (
    <section className="schedule-card" aria-labelledby="showtime-change-heading">
      <h2 id="showtime-change-heading" tabIndex={-1} ref={heading}>
        {mode === 'edit' ? 'Sửa' : 'Hủy'} suất chiếu #{id}
      </h2>
      {warning && (
        <p role="alert" className="notice notice-error">
          ⚠ {warning}
        </p>
      )}
      {!detail && !warning && <p role="status">Đang tải suất chiếu…</p>}
      {detail && (
        <>
          <p>
            {detail.showtime.movieTitle}, {detail.showtime.roomName},{' '}
            {formatScheduleTime(detail.showtime.startTime)}
          </p>
          {!detail.canModify && (
            <p role="alert" className="notice notice-error">
              ⚠ Không thể sửa hoặc hủy: {detail.held} ghế đang giữ, {detail.sold} ghế đã bán; suất
              phải chưa bắt đầu và chưa bị hủy.
            </p>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset className="schedule-fields" disabled={busy || !detail.canModify}>
              {mode === 'edit' ? (
                <>
                  <label>
                    Phim thay thế
                    <select value={movieId} onChange={(e) => setMovieId(e.target.value)} required>
                      <option value="">Chọn phim đã duyệt</option>
                      {overview.movies.map((movie) => (
                        <option key={movie.id} value={movie.id}>
                          {movie.title} ({movie.durationMin} phút)
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Phòng mới
                    <select value={roomId} onChange={(e) => setRoomId(e.target.value)} required>
                      <option value="">Chọn phòng đang hoạt động</option>
                      {overview.rooms.map((room) => (
                        <option key={room.id} value={room.id}>
                          {room.name}, {room.screenType}
                        </option>
                      ))}
                    </select>
                  </label>
                  <ScheduleDateTimeInput
                    kind="date"
                    label="Ngày chiếu mới"
                    value={date}
                    onChange={setDate}
                  />
                  <ScheduleDateTimeInput
                    kind="time"
                    label="Giờ bắt đầu mới (giờ Việt Nam)"
                    value={time}
                    onChange={setTime}
                  />
                  {duration && Number.isFinite(start) ? (
                    <p>
                      Hết phim{' '}
                      {formatScheduleTime(new Date(start + duration * 60000).toISOString())}; dọn
                      xong{' '}
                      {formatScheduleTime(
                        new Date(
                          start + (duration + overview.cleaningMinutesDefault) * 60000,
                        ).toISOString(),
                      )}{' '}
                      (dự kiến).
                    </p>
                  ) : null}
                  {detail.showtime.requestId && (
                    <p>
                      Suất thuộc yêu cầu #{detail.showtime.requestId}: phim và ngày mới phải nằm
                      trong yêu cầu.
                    </p>
                  )}
                </>
              ) : (
                <label>
                  Lý do hủy
                  <input
                    required
                    maxLength={1000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              )}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={mode === 'cancel' && !reason.trim()}
              >
                {busy
                  ? 'Đang kiểm tra và lưu…'
                  : mode === 'edit'
                    ? 'Lưu thay đổi'
                    : 'Xác nhận hủy suất chiếu'}
              </button>
            </fieldset>
          </form>
        </>
      )}
      {conflict && (
        <div role="alert" className="notice notice-error">
          <p>
            ⚠{' '}
            {conflict.status === 'CONFLICT'
              ? 'Trùng lịch phòng. Chưa lưu thay đổi.'
              : 'Phim, phòng hoặc thời gian không hợp lệ. Chưa lưu thay đổi.'}
          </p>
          {conflict.conflictingShowtimes.map((show) => (
            <p key={show.showtimeId}>
              Trùng #{show.showtimeId}: {show.movieTitle}, {show.roomName},{' '}
              {formatScheduleTime(show.startTime)} – {formatScheduleTime(show.occupiedUntil)} (gồm
              dọn phòng).
            </p>
          ))}
          {!!conflict.nearestAvailableStartTimes.length && (
            <p>
              Giờ trống gợi ý:{' '}
              {conflict.nearestAvailableStartTimes.map(formatScheduleTime).join(', ')}.
            </p>
          )}
        </div>
      )}
      <button type="button" className="btn btn-outline" disabled={busy} onClick={onClose}>
        Đóng biểu mẫu
      </button>
    </section>
  );
}
