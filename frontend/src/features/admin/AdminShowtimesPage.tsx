import { useCallback, useEffect, useState } from 'react';
import { navigate, useLocation } from '../../app/router.js';
import { ApiError } from '../../shared/api/http.js';
import { useAuth } from '../auth/AuthContext.js';
import {
  formatScheduleTime as time,
  getSchedule,
  getScheduleRequest,
  repeatDrafts,
  saveSchedule,
} from './schedulingApi.js';
import type { BatchResult, Overview, RequestContext, ShowtimeDraft } from './schedulingApi.js';
import './scheduling.css';
import { ScheduleDateTimeInput } from './ScheduleDateTimeInput.js';
import { ShowtimeChangeForm } from './ShowtimeChangeForm.js';

const failureLabels: Record<string, string> = {
  CONFLICT: 'Trùng lịch phòng',
  ROOM_NOT_AVAILABLE: 'Phòng không tồn tại hoặc đã ngừng hoạt động',
  FILM_NOT_AVAILABLE: 'Phim chưa được duyệt, thiếu thời lượng hoặc nhà phát hành không hoạt động',
  INVALID_TIME: 'Giờ bắt đầu đã qua',
};

const errorLabels: Record<string, string> = {
  SESSION_INVALID: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  CSRF_INVALID: 'Phiên làm việc không còn hợp lệ. Vui lòng đăng nhập lại.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
};

export function AdminShowtimesPage() {
  const { search } = useLocation();
  const requestId = new URLSearchParams(search).get('requestId') ?? '';
  return <ScheduleForm key={requestId} requestId={requestId} />;
}

function ScheduleForm({ requestId }: { requestId: string }) {
  const { clearSession } = useAuth();
  const [today] = useState(() => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10));
  const [dateFrom, setDateFrom] = useState(today),
    [dateTo, setDateTo] = useState(today);
  const [movieId, setMovieId] = useState(''),
    [roomId, setRoomId] = useState('');
  const [times, setTimes] = useState(['18:00']),
    [repeat, setRepeat] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null),
    [request, setRequest] = useState<RequestContext | null>(null);
  const [drafts, setDrafts] = useState<ShowtimeDraft[]>([]),
    [result, setResult] = useState<BatchResult | null>(null);
  const [message, setMessage] = useState(''),
    [error, setError] = useState('');
  const [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false),
    [revision, setRevision] = useState(0);
  const [change, setChange] = useState<{ id: string; mode: 'edit' | 'cancel' } | null>(null);
  const [filterMovie, setFilterMovie] = useState('');

  const handleError = useCallback(
    (err: unknown, fallback: string) => {
      const apiError = err instanceof ApiError ? err : null;
      const label = apiError && errorLabels[apiError.code];
      setError(
        label ||
          (apiError && apiError.status !== 0 && typeof apiError.details.message === 'string'
            ? apiError.details.message
            : fallback),
      );
      if (
        apiError &&
        (apiError.status === 401 ||
          apiError.code === 'SESSION_INVALID' ||
          apiError.code === 'CSRF_INVALID')
      ) {
        clearSession();
        navigate(
          `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
          true,
        );
      }
    },
    [clearSession],
  );

  useEffect(() => {
    let cancelled = false;
    getSchedule(dateFrom, dateTo)
      .then((data) => {
        if (!cancelled) {
          setOverview(data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        handleError(err, 'Không tải được lịch phòng. Vui lòng kiểm tra kết nối rồi thử lại.');
      });
    return () => {
      cancelled = true;
    };
  }, [dateFrom, dateTo, revision, handleError]);

  useEffect(() => {
    if (!requestId) return;
    let cancelled = false;
    getScheduleRequest(requestId)
      .then((data) => {
        if (cancelled) return;
        setRequest(data);
        setMovieId(data.movieId);
        setDateFrom(data.dateFrom);
        setDateTo(data.dateTo);
        setRepeat(true);
        const validTimes = data.preferredTimes.filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
        if (validTimes.length) setTimes(validTimes);
      })
      .catch((err) => {
        if (!cancelled)
          handleError(err, 'Không tải được yêu cầu. Vui lòng kiểm tra kết nối rồi thử lại.');
      });
    return () => {
      cancelled = true;
    };
  }, [requestId, handleError]);

  function addDrafts() {
    try {
      const additions = repeatDrafts(
        movieId,
        roomId,
        dateFrom,
        repeat ? dateTo : dateFrom,
        times,
        requestId || undefined,
      );
      if (drafts.length + additions.length > 366) throw new Error('Mỗi lần lưu tối đa 366 suất.');
      setDrafts([...drafts, ...additions]);
      setResult(null);
      setError('');
      setMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dữ liệu không hợp lệ.');
    }
  }

  async function save() {
    setSaving(true);
    setResult(null);
    setError('');
    setMessage('');
    try {
      const saved = await saveSchedule(drafts);
      setResult(saved);
      setDrafts([]);
      setRevision((v) => v + 1);
      setMessage(`Đã tạo ${saved.showtimes.length} suất chiếu. Lịch phòng đã được cập nhật.`);
      if (requestId) {
        // A complete request no longer has ACCEPTED handoff context. Do not silently submit again.
        getScheduleRequest(requestId)
          .then(setRequest)
          .catch((err) => {
            setRequest(null);
            // Completion legitimately removes the ACCEPTED handoff context.
            if (!(err instanceof ApiError) || err.code !== 'REQUEST_NOT_ACCEPTED')
              handleError(
                err,
                'Đã lưu suất chiếu nhưng chưa tải lại được yêu cầu. Hãy tải lại trang.',
              );
          });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        const rejected = err.details.result as BatchResult | undefined;
        if (rejected) setResult(rejected);
      }
      handleError(
        err,
        'Không nhận được kết quả lưu. Hãy tải lại lịch để kiểm tra trước khi gửi lại.',
      );
    } finally {
      setSaving(false);
    }
  }
  const movie = overview?.movies.find((m) => m.id === movieId);
  return (
    <section className="schedule-page">
      <header>
        <h1 className="page-title">Lập lịch chiếu</h1>
        <p>Chọn phim và phòng, kiểm tra thời lượng cùng khoảng dọn phòng trước khi lưu.</p>
      </header>
      {loading && <p role="status">Đang tải lịch phòng…</p>}
      {error && (
        <div role="alert" className="notice notice-error">
          <span aria-hidden="true">⚠ </span>
          {error}
        </div>
      )}
      {message && (
        <p role="status" className="notice notice-success">
          <span aria-hidden="true">✓ </span>
          {message}
        </p>
      )}
      {request && (
        <aside className="schedule-card">
          <h2>
            Yêu cầu #{request.requestId} — {request.movieTitle}
          </h2>
          <p>
            Cần {request.screeningsPerDay} suất/ngày từ{' '}
            {request.dateFrom.split('-').reverse().join('/')} đến{' '}
            {request.dateTo.split('-').reverse().join('/')}. Đã có{' '}
            {request.scheduledShowtimes.filter((s) => s.status === 'SCHEDULED').length} suất. Chỉ
            hoàn tất yêu cầu khi đủ suất mỗi ngày.
          </p>
          {request.notes && <p>{request.notes}</p>}
        </aside>
      )}
      {overview && (
        <div className="schedule-columns">
          <div className="schedule-card">
            <h2>Thêm suất chiếu</h2>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                addDrafts();
              }}
            >
              <fieldset disabled={saving || (!!requestId && !request)} className="schedule-fields">
                <label>
                  Phim
                  <select
                    value={movieId}
                    onChange={(e) => setMovieId(e.target.value)}
                    disabled={!!requestId}
                  >
                    <option value="">Chọn phim đã duyệt</option>
                    {overview.movies.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title} ({m.durationMin} phút)
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Phòng
                  <select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
                    <option value="">Chọn phòng đang hoạt động</option>
                    {overview.rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}, {r.screenType}
                      </option>
                    ))}
                  </select>
                </label>
                <ScheduleDateTimeInput
                  kind="date"
                  label="Ngày chiếu / từ ngày"
                  value={dateFrom}
                  onChange={(value) => {
                    setDateFrom(value);
                    if (!repeat || dateTo < value) setDateTo(value);
                  }}
                />
                <label className="schedule-repeat">
                  <input
                    type="checkbox"
                    checked={repeat}
                    onChange={(e) => {
                      setRepeat(e.target.checked);
                      if (!e.target.checked) setDateTo(dateFrom);
                    }}
                  />
                  Lặp hằng ngày
                </label>
                {repeat && (
                  <ScheduleDateTimeInput
                    kind="date"
                    label="Đến ngày"
                    min={dateFrom}
                    value={dateTo}
                    onChange={setDateTo}
                  />
                )}
                <div className="schedule-times" role="group" aria-labelledby="schedule-times-label">
                  <span id="schedule-times-label">Giờ bắt đầu (giờ Việt Nam)</span>
                  {times.map((startTime, index) => (
                    <div className="schedule-time-row" key={index}>
                      <ScheduleDateTimeInput
                        kind="time"
                        label={`Suất ${index + 1}`}
                        value={startTime}
                        ariaLabel={`Giờ bắt đầu ${index + 1} (giờ Việt Nam)`}
                        describedBy="schedule-time-help"
                        onChange={(newTime) =>
                          setTimes(times.map((value, i) => (i === index ? newTime : value)))
                        }
                      />
                      {times.length > 1 && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          aria-label={`Bỏ giờ chiếu ${index + 1}`}
                          onClick={() => setTimes(times.filter((_, i) => i !== index))}
                        >
                          Bỏ giờ
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setTimes([...times, ''])}
                  >
                    Thêm giờ chiếu
                  </button>
                </div>
                <small id="schedule-time-help">
                  Nhập giờ theo HH:mm hoặc bấm biểu tượng đồng hồ. Thêm giờ chiếu nếu cần nhiều suất
                  trong ngày.
                </small>
                <p>
                  {movie ? `Thời lượng ${movie.durationMin} phút + ` : ''}Dọn phòng:{' '}
                  {overview.cleaningMinutesDefault} phút. Suất kế tiếp được bắt đầu ngay khi khoảng
                  dọn kết thúc.
                </p>
                <button type="submit" className="btn btn-outline">
                  Thêm vào danh sách chờ lưu
                </button>
              </fieldset>
            </form>
          </div>
          <div className="schedule-card">
            <h2>Lịch phòng hiện có</h2>
            <label className="schedule-fields">
              Lọc lịch theo phim
              <select value={filterMovie} onChange={(event) => setFilterMovie(event.target.value)}>
                <option value="">Tất cả phim</option>
                {overview.movies.map((movie) => (
                  <option key={movie.id} value={movie.id}>
                    {movie.title}
                  </option>
                ))}
              </select>
            </label>
            <p>
              Lịch từ {dateFrom.split('-').reverse().join('/')} đến{' '}
              {dateTo.split('-').reverse().join('/')}, gồm cả khoảng dọn phòng.
            </p>
            <button
              type="button"
              className="btn btn-outline"
              disabled={saving}
              onClick={() => setRevision((v) => v + 1)}
            >
              Tải lại lịch
            </button>
            <div className="schedule-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Phòng / phim</th>
                    <th>Bắt đầu</th>
                    <th>Hết phim</th>
                    <th>Dọn xong</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.showtimes
                    .filter(
                      (s) =>
                        (!roomId || s.roomId === roomId) &&
                        (!filterMovie || s.movieId === filterMovie),
                    )
                    .map((s) => (
                      <tr
                        key={s.showtimeId}
                        className={
                          change?.id === s.showtimeId ? 'schedule-row-selected' : undefined
                        }
                      >
                        <td>
                          {s.roomName}
                          <br />
                          {s.movieTitle}
                        </td>
                        <td className="schedule-time-cell">
                          <strong>{time(s.startTime).split(' ')[0]}</strong>
                          <span>{time(s.startTime).split(' ').slice(1).join(' ')}</span>
                        </td>
                        <td className="schedule-time-cell">
                          <strong>{time(s.filmEndTime).split(' ')[0]}</strong>
                          <span>{time(s.filmEndTime).split(' ').slice(1).join(' ')}</span>
                        </td>
                        <td className="schedule-time-cell">
                          <strong>{time(s.occupiedUntil).split(' ')[0]}</strong>
                          <span>{time(s.occupiedUntil).split(' ').slice(1).join(' ')}</span>
                        </td>
                        <td className="schedule-row-actions">
                          <button
                            type="button"
                            className="btn btn-outline"
                            aria-label={`Sửa suất #${s.showtimeId}`}
                            disabled={saving || !!change}
                            onClick={() => {
                              setError('');
                              setMessage('');
                              setChange({ id: s.showtimeId, mode: 'edit' });
                            }}
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline"
                            aria-label={`Hủy suất #${s.showtimeId}`}
                            disabled={saving || !!change}
                            onClick={() => {
                              setError('');
                              setMessage('');
                              setChange({ id: s.showtimeId, mode: 'cancel' });
                            }}
                          >
                            Hủy
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {!overview.showtimes.some(
              (s) =>
                (!roomId || s.roomId === roomId) && (!filterMovie || s.movieId === filterMovie),
            ) && <p>Chưa có suất chiếu trong khoảng này.</p>}
            {!!overview.cancelledShowtimes?.length && (
              <details className="schedule-history">
                <summary>
                  <span>Xem lịch sử suất đã hủy</span>
                  <span
                    className="schedule-history-count"
                    aria-label={`${overview.cancelledShowtimes.length} suất đã hủy`}
                  >
                    {overview.cancelledShowtimes.length}
                  </span>
                  <svg className="schedule-history-chevron" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </summary>
                <ul>
                  {overview.cancelledShowtimes.map((show) => (
                    <li key={show.showtimeId}>
                      Suất #{show.showtimeId}: {show.movieTitle}, {show.roomName},{' '}
                      {time(show.startTime)} — Đã hủy
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </div>
      )}
      {change && overview && (
        <ShowtimeChangeForm
          key={`${change.id}-${change.mode}`}
          id={change.id}
          mode={change.mode}
          overview={overview}
          onError={handleError}
          onRefresh={() => setRevision((v) => v + 1)}
          onClose={() => {
            setChange(null);
            setRevision((v) => v + 1);
          }}
          onSaved={(message) => {
            setChange(null);
            setError('');
            setMessage(message);
            setRevision((v) => v + 1);
          }}
        />
      )}
      <div className="schedule-card">
        <h2>Danh sách chờ lưu ({drafts.length})</h2>
        <p>
          Mọi suất sẽ được kiểm tra cùng nhau. Nếu bất kỳ suất nào bị trùng, cả danh sách sẽ chưa
          được lưu.
        </p>
        <ol className="schedule-drafts">
          {drafts.map((draft, i) => (
            <li key={i}>
              <span>
                {overview?.movies.find((m) => m.id === draft.movieId)?.title},{' '}
                {overview?.rooms.find((r) => r.id === draft.roomId)?.name}, {time(draft.startTime)}
                {overview && (
                  <small className="schedule-draft-end">
                    {' '}
                    → Hết phim{' '}
                    {time(
                      new Date(
                        Date.parse(draft.startTime) +
                          (overview.movies.find((m) => m.id === draft.movieId)?.durationMin ?? 0) *
                            60000,
                      ).toISOString(),
                    )}
                    ; dọn xong{' '}
                    {time(
                      new Date(
                        Date.parse(draft.startTime) +
                          ((overview.movies.find((m) => m.id === draft.movieId)?.durationMin ?? 0) +
                            overview.cleaningMinutesDefault) *
                            60000,
                      ).toISOString(),
                    )}{' '}
                    (dự kiến).
                  </small>
                )}
              </span>
              <button
                type="button"
                disabled={saving}
                className="btn btn-outline"
                onClick={() => {
                  setDrafts(drafts.filter((_, index) => index !== i));
                  setResult(null);
                }}
              >
                Bỏ suất {i + 1}
              </button>
            </li>
          ))}
        </ol>
        {result?.status === 'REJECTED' && (
          <div role="alert" className="notice notice-error">
            <h3>
              <span aria-hidden="true">⚠ </span>Chưa lưu suất nào
            </h3>
            <ul>
              {result.failures.map(({ candidateIndex, result: check }) => (
                <li key={candidateIndex}>
                  <strong>
                    Suất {candidateIndex + 1}:{' '}
                    {failureLabels[check.status] ?? 'Suất chiếu không hợp lệ'}
                  </strong>
                  {check.conflictingShowtimes.map((s) => (
                    <p key={s.showtimeId}>
                      Trùng #{s.showtimeId}: {s.movieTitle}, {s.roomName}, {time(s.startTime)} –{' '}
                      {time(s.occupiedUntil)} (gồm dọn phòng).
                    </p>
                  ))}
                  {!!check.conflictingCandidateIndexes.length && (
                    <p>
                      Trùng với suất chờ lưu:{' '}
                      {check.conflictingCandidateIndexes.map((i) => i + 1).join(', ')}.
                    </p>
                  )}
                  {!!check.nearestAvailableStartTimes.length && (
                    <p>
                      Giờ trống gợi ý: {check.nearestAvailableStartTimes.map(time).join(', ')}. Bỏ
                      suất bị trùng rồi thêm lại với giờ mới.
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving || !drafts.length}
          onClick={() => void save()}
        >
          {saving ? 'Đang kiểm tra và lưu…' : 'Xác nhận lập lịch'}
        </button>
      </div>
    </section>
  );
}
