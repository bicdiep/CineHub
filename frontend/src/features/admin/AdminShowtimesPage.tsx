import { useEffect, useState } from 'react';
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

const failureLabels: Record<string, string> = {
  CONFLICT: 'Trùng lịch phòng',
  ROOM_NOT_AVAILABLE: 'Phòng không tồn tại hoặc đã ngừng hoạt động',
  FILM_NOT_AVAILABLE: 'Phim chưa được duyệt, thiếu thời lượng hoặc nhà phát hành không hoạt động',
  INVALID_TIME: 'Giờ bắt đầu đã qua',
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
        setError(
          err instanceof ApiError
            ? String(err.details.message ?? err.code)
            : 'Không tải được lịch phòng.',
        );
        if (err instanceof ApiError && err.status === 401) {
          clearSession();
          navigate(
            `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
            true,
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [dateFrom, dateTo, revision, clearSession]);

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
          setError(
            err instanceof ApiError
              ? String(err.details.message ?? err.code)
              : 'Không tải được yêu cầu.',
          );
      });
    return () => {
      cancelled = true;
    };
  }, [requestId]);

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
          .catch(() => {
            setRequest(null);
          });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        const rejected = err.details.result as BatchResult | undefined;
        if (rejected) setResult(rejected);
        setError(String(err.details.message ?? err.code));
        if (err.status === 401) {
          clearSession();
          navigate(
            `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
            true,
          );
        }
      } else
        setError('Không nhận được kết quả lưu. Hãy tải lại lịch để kiểm tra trước khi gửi lại.');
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
        <div role="alert" className="schedule-error">
          {error}
        </div>
      )}
      {message && (
        <p role="status" className="schedule-success">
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
                        {r.name} · {r.screenType}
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
                    onChange={(e) => setRepeat(e.target.checked)}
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
                          className="btn btn-secondary"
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
                    className="btn btn-secondary"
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
                <button type="submit" className="btn btn-secondary">
                  Thêm vào danh sách chờ lưu
                </button>
              </fieldset>
            </form>
          </div>
          <div className="schedule-card">
            <h2>Lịch phòng hiện có</h2>
            <p>
              Lịch từ {dateFrom.split('-').reverse().join('/')} đến{' '}
              {dateTo.split('-').reverse().join('/')}, gồm cả khoảng dọn phòng.
            </p>
            <button
              type="button"
              className="btn btn-secondary"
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
                  </tr>
                </thead>
                <tbody>
                  {overview.showtimes
                    .filter((s) => !roomId || s.roomId === roomId)
                    .map((s) => (
                      <tr key={s.showtimeId}>
                        <td>
                          {s.roomName}
                          <br />
                          {s.movieTitle}
                        </td>
                        <td>{time(s.startTime)}</td>
                        <td>{time(s.filmEndTime)}</td>
                        <td>{time(s.occupiedUntil)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {!overview.showtimes.some((s) => !roomId || s.roomId === roomId) && (
              <p>Chưa có suất chiếu trong khoảng này.</p>
            )}
          </div>
        </div>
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
                {overview?.movies.find((m) => m.id === draft.movieId)?.title} ·{' '}
                {overview?.rooms.find((r) => r.id === draft.roomId)?.name} · {time(draft.startTime)}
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
                className="btn btn-secondary"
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
          <div role="alert">
            <h3>Chưa lưu suất nào</h3>
            <ul>
              {result.failures.map(({ candidateIndex, result: check }) => (
                <li key={candidateIndex}>
                  <strong>
                    Suất {candidateIndex + 1}: {failureLabels[check.status] ?? check.status}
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
                      Giờ trống gợi ý: {check.nearestAvailableStartTimes.map(time).join(' · ')}. Bỏ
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
