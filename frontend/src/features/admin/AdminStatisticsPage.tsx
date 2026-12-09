import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { ApiError } from '../../shared/api/http.js';
import { formatShowtime, formatVnd, roomLabel } from '../../shared/utils/format.js';
import { useAuth } from '../auth/AuthContext.js';
import { RevenueBreakdown } from '../distributor/RevenueBreakdown.js';
import { ShareChart, TrendChart } from '../distributor/RevenueCharts.js';
import type { ShareKind, TrendKind } from '../distributor/RevenueCharts.js';
import {
  MAX_COLORS,
  movieSlices,
  ticketTypeSlices,
  trendPoints,
} from '../distributor/revenueSlices.js';
import type { DonutSlice } from '../distributor/revenueSlices.js';
import { fetchCinemaSales } from './adminSalesApi.js';
import type { CinemaSalesReport } from './adminSalesApi.js';

type PeriodMode = 'week' | 'month' | 'year' | 'custom';

const MODES: { key: PeriodMode; label: string }[] = [
  { key: 'week', label: 'Theo tuần' },
  { key: 'month', label: 'Theo tháng' },
  { key: 'year', label: 'Theo năm' },
  { key: 'custom', label: 'Tuỳ chọn' },
];

const FIRST_YEAR = 2026;

const vietnamToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

const displayDate = (isoDate: string) => isoDate.split('-').reverse().join('/');
const showtimeText = (iso: string) => formatShowtime(iso).replace(' · ', ' ');

function weekRange(isoDate: string): { from: string; to: string } {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d!));
  const weekday = utc.getUTCDay();
  const offsetToMon = weekday === 0 ? -6 : 1 - weekday;
  const mon = new Date(utc.getTime() + offsetToMon * 86_400_000);
  const sun = new Date(mon.getTime() + 6 * 86_400_000);
  return { from: mon.toISOString().slice(0, 10), to: sun.toISOString().slice(0, 10) };
}

function monthRange(month: string): { from: string; to: string } {
  const [year, m] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year!, m!, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${lastDay}` };
}

function roomSlices({ byRoom, options }: CinemaSalesReport): DonutSlice[] {
  const stable = options.rooms.length <= MAX_COLORS;
  const slices: DonutSlice[] = byRoom.slice(0, MAX_COLORS).map((room, rank) => ({
    key: room.roomId,
    label: roomLabel(room.roomName),
    revenue: room.revenue,
    tickets: room.tickets,
    color: 1 + (stable ? options.rooms.findIndex((r) => r.roomId === room.roomId) : rank),
  }));
  const rest = byRoom.slice(MAX_COLORS);
  if (rest.length > 0) {
    slices.push({
      key: 'others',
      label: `${rest.length} phòng khác`,
      revenue: rest.reduce((sum, r) => sum + BigInt(r.revenue), 0n).toString(),
      tickets: rest.reduce((sum, r) => sum + r.tickets, 0),
      color: 0,
    });
  }
  return slices;
}

type Result = { key: string } & ({ report: CinemaSalesReport } | { error: string });

/** UC21 Cinema-wide Sales Statistics ('Thống kê'). */
export function AdminStatisticsPage() {
  const { clearSession } = useAuth();
  const [today] = useState(vietnamToday);
  const [mode, setMode] = useState<PeriodMode>('month');
  const [weekDay, setWeekDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selectedYear, setSelectedYear] = useState(today.slice(0, 4));
  const [customFrom, setCustomFrom] = useState(`${today.slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(today);
  const [movieId, setMovieId] = useState('');
  const [roomId, setRoomId] = useState('');
  const [showtimeId, setShowtimeId] = useState('');
  const [trendKind, setTrendKind] = useState<TrendKind>('column');
  const [movieKind, setMovieKind] = useState<ShareKind>('pie');
  const [roomKind, setRoomKind] = useState<ShareKind>('pie');
  const [typeKind, setTypeKind] = useState<ShareKind>('pie');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);

  const { from, to } =
    mode === 'week'
      ? weekRange(weekDay)
      : mode === 'month'
        ? monthRange(month)
        : mode === 'year'
          ? { from: `${selectedYear}-01-01`, to: `${selectedYear}-12-31` }
          : { from: customFrom, to: customTo };

  const periodError =
    !from || !to
      ? 'Vui lòng chọn đầy đủ ngày.'
      : from > to
        ? 'Ngày bắt đầu phải trước hoặc trùng ngày kết thúc. Vui lòng chọn lại.'
        : '';

  const requestKey = [from, to, movieId, roomId, showtimeId, attempt].join('|');

  useEffect(() => {
    if (periodError) return;
    let active = true;
    fetchCinemaSales({ from, to, movieId, roomId, showtimeId })
      .then((report) => {
        if (active) setResult({ key: requestKey, report });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent('/admin/reports')}`, true);
          return;
        }
        const message =
          error instanceof ApiError
            ? error.message
            : 'Không thể tải báo cáo thống kê. Vui lòng thử lại.';
        setResult({ key: requestKey, error: message });
      });
    return () => {
      active = false;
    };
  }, [periodError, requestKey, from, to, movieId, roomId, showtimeId, clearSession]);

  const current = result?.key === requestKey ? result : null;
  const report = current && 'report' in current ? current.report : null;
  const options = result && 'report' in result ? result.report.options : null;
  const movies = options?.movies ?? [];
  const rooms = options?.rooms ?? [];
  const showtimes = (options?.showtimes ?? []).filter((s) => !movieId || s.movieId === movieId);

  const onlyMovie = report?.byMovie.length === 1 ? report.byMovie[0]! : null;
  const onlyRoom = report?.byRoom.length === 1 ? report.byRoom[0]! : null;
  const chosenShowtime = showtimeId ? (report?.byShowtime[0] ?? null) : null;
  const topMovie = report?.byMovie[0] ?? null;

  const changePeriod = (apply: () => void) => {
    apply();
    setShowtimeId('');
  };

  const [year, monthNumber] = month.split('-');
  const years = Array.from(
    { length: Math.max(1, Number(today.slice(0, 4)) - FIRST_YEAR + 1) },
    (_, i) => String(FIRST_YEAR + i),
  );

  return (
    <div className="admin-portal admin-sales-portal">
      <header className="admin-header admin-sales-header">
        <div>
          <h1 className="page-title">Thống kê doanh thu rạp</h1>
          <p className="page-tagline">
            Báo cáo doanh thu và lượng vé đã bán theo tuần, tháng, năm, theo phim và theo phòng
            chiếu.
          </p>
        </div>
        <Link to="/admin/tickets" className="btn btn-outline">
          Tra cứu vé đã bán
        </Link>
      </header>

      <form className="revenue-panel revenue-filters" onSubmit={(e) => e.preventDefault()}>
        <div className="portal-tabs" role="group" aria-label="Kiểu kỳ báo cáo">
          {MODES.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={mode === item.key}
              className={`portal-tab-btn ${mode === item.key ? 'is-active' : ''}`}
              onClick={() => changePeriod(() => setMode(item.key))}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="revenue-fields">
          {mode === 'week' && (
            <label>
              Ngày trong tuần
              <input
                type="date"
                value={weekDay}
                onChange={(e) => changePeriod(() => setWeekDay(e.target.value))}
              />
            </label>
          )}
          {mode === 'month' && (
            <>
              <label>
                Tháng
                <select
                  value={monthNumber}
                  onChange={(e) => changePeriod(() => setMonth(`${year}-${e.target.value}`))}
                >
                  {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => (
                    <option key={m} value={m}>
                      Tháng {Number(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Năm
                <select
                  value={year}
                  onChange={(e) => changePeriod(() => setMonth(`${e.target.value}-${monthNumber}`))}
                >
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {mode === 'year' && (
            <label>
              Năm
              <select
                value={selectedYear}
                onChange={(e) => changePeriod(() => setSelectedYear(e.target.value))}
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === 'custom' && (
            <>
              <label>
                Từ ngày
                <input
                  type="date"
                  value={customFrom}
                  aria-invalid={Boolean(periodError)}
                  onChange={(e) => changePeriod(() => setCustomFrom(e.target.value))}
                />
              </label>
              <label>
                Đến ngày
                <input
                  type="date"
                  value={customTo}
                  aria-invalid={Boolean(periodError)}
                  onChange={(e) => changePeriod(() => setCustomTo(e.target.value))}
                />
              </label>
            </>
          )}

          <label>
            Phim
            <select
              value={movieId}
              onChange={(e) => {
                setMovieId(e.target.value);
                setShowtimeId('');
              }}
            >
              <option value="">Tất cả phim</option>
              {movies.map((m) => (
                <option key={m.movieId} value={m.movieId}>
                  {m.title}
                </option>
              ))}
              {movieId && !movies.some((m) => m.movieId === movieId) && (
                <option value={movieId}>Phim đã chọn</option>
              )}
            </select>
          </label>

          <label>
            Phòng chiếu
            <select
              value={roomId}
              onChange={(e) => {
                setRoomId(e.target.value);
                setShowtimeId('');
              }}
            >
              <option value="">Tất cả phòng</option>
              {rooms.map((r) => (
                <option key={r.roomId} value={r.roomId}>
                  {roomLabel(r.roomName)}
                </option>
              ))}
              {roomId && !rooms.some((r) => r.roomId === roomId) && (
                <option value={roomId}>Phòng đã chọn</option>
              )}
            </select>
          </label>

          <label>
            Suất chiếu
            <select value={showtimeId} onChange={(e) => setShowtimeId(e.target.value)}>
              <option value="">Tất cả suất chiếu</option>
              {showtimes.map((s) => (
                <option key={s.showtimeId} value={s.showtimeId}>
                  {showtimeText(s.startTime)}, {s.movieTitle}
                </option>
              ))}
            </select>
          </label>
        </div>
      </form>

      {periodError ? (
        <div className="distributor-error-box" role="alert">
          <span aria-hidden="true">(!) </span>
          {periodError}
        </div>
      ) : !current ? (
        <p className="distributor-note" role="status">
          Đang tải thống kê doanh thu…
        </p>
      ) : 'error' in current ? (
        <div className="distributor-error-box" role="alert">
          <span aria-hidden="true">(!) </span>
          {current.error}{' '}
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Thử lại
          </button>
        </div>
      ) : null}

      {!periodError && report && (
        <>
          <section aria-label="Tổng quan doanh thu rạp">
            <p className="revenue-period">
              Kỳ báo cáo:{' '}
              {report.from === report.to
                ? displayDate(report.from)
                : `${displayDate(report.from)} – ${displayDate(report.to)}`}
              {onlyMovie && `, phim ${onlyMovie.title}`}
              {onlyRoom && `, ${roomLabel(onlyRoom.roomName)}`}
              {chosenShowtime && `, suất ${showtimeText(chosenShowtime.startTime)}`}
            </p>
            <dl className="revenue-totals">
              <div className="revenue-panel">
                <dt>Tổng doanh thu</dt>
                <dd>{formatVnd(report.totals.revenue)}</dd>
              </div>
              <div className="revenue-panel">
                <dt>Số vé đã bán</dt>
                <dd>{report.totals.tickets}</dd>
              </div>
              <div className="revenue-panel">
                <dt>Phim bán chạy nhất</dt>
                <dd className="admin-kpi-subval">
                  {topMovie ? `${topMovie.title} (${topMovie.tickets} vé)` : 'Chưa có dữ liệu'}
                </dd>
              </div>
            </dl>
          </section>

          {report.totals.tickets === 0 && (
            <p className="distributor-note" role="status">
              Không có doanh số trong kỳ này.
            </p>
          )}

          {report.totals.tickets > 0 && (
            <>
              {report.from !== report.to && (
                <TrendChart
                  title="Diễn biến doanh thu"
                  points={trendPoints(report, today)}
                  kind={trendKind}
                  onKind={setTrendKind}
                />
              )}

              <div className="revenue-grid">
                {!onlyMovie && (
                  <ShareChart
                    title="Tỷ trọng theo phim"
                    slices={movieSlices(report)}
                    kind={movieKind}
                    onKind={setMovieKind}
                  />
                )}
                {!onlyRoom && (
                  <ShareChart
                    title="Tỷ trọng theo phòng chiếu"
                    slices={roomSlices(report)}
                    kind={roomKind}
                    onKind={setRoomKind}
                  />
                )}
                <ShareChart
                  title="Theo loại vé"
                  slices={ticketTypeSlices(report)}
                  kind={typeKind}
                  onKind={setTypeKind}
                />
              </div>

              <div className="revenue-grid">
                <RevenueBreakdown
                  title="Bảng xếp hạng phim bán chạy"
                  labelHeading="Phim"
                  rows={report.byMovie.map((m, idx) => ({
                    ...m,
                    key: m.movieId,
                    label: `#${idx + 1} ${m.title}`,
                  }))}
                />
                <RevenueBreakdown
                  title="Doanh thu theo phòng chiếu"
                  labelHeading="Phòng chiếu"
                  rows={report.byRoom.map((r) => ({
                    ...r,
                    key: r.roomId,
                    label: roomLabel(r.roomName),
                  }))}
                />
              </div>

              <div className="revenue-grid">
                {report.from !== report.to && (
                  <RevenueBreakdown
                    title="Theo ngày bán"
                    labelHeading="Ngày"
                    rows={report.byDate.map((d) => ({
                      ...d,
                      key: d.date,
                      label: displayDate(d.date),
                    }))}
                  />
                )}
                {!chosenShowtime && (
                  <RevenueBreakdown
                    title="Theo suất chiếu"
                    labelHeading="Suất chiếu"
                    rows={report.byShowtime.map((s) => ({
                      ...s,
                      key: s.showtimeId,
                      label: [
                        showtimeText(s.startTime),
                        roomLabel(s.roomName),
                        ...(onlyMovie ? [] : [s.movieTitle]),
                      ].join(', '),
                    }))}
                  />
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
