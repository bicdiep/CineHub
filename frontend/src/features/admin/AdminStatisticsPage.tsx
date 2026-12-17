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
import { extractAdminSalesErrorMessage, fetchCinemaSales } from './adminSalesApi.js';
import type { CinemaSalesReport } from './adminSalesApi.js';

type PeriodMode = 'day' | 'week' | 'month' | 'year' | 'custom';
type ReportView = 'overview' | 'movies' | 'rooms' | 'dates' | 'showtimes' | 'types';

const REPORT_VIEWS: { key: ReportView; label: string }[] = [
  { key: 'overview', label: 'Tổng quan' },
  { key: 'movies', label: 'Phim' },
  { key: 'rooms', label: 'Phòng chiếu' },
  { key: 'dates', label: 'Theo ngày' },
  { key: 'showtimes', label: 'Suất chiếu' },
  { key: 'types', label: 'Loại vé' },
];

const MODES: { key: PeriodMode; label: string }[] = [
  { key: 'day', label: 'Theo ngày' },
  { key: 'week', label: 'Theo tuần' },
  { key: 'month', label: 'Theo tháng' },
  { key: 'year', label: 'Theo năm' },
  { key: 'custom', label: 'Tuỳ chọn' },
];

const FIRST_YEAR = 2026;
const SHOWTIME_PAGE_SIZE = 10;

const vietnamToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

const displayDate = (isoDate: string) => isoDate.split('-').reverse().join('/');
const showtimeText = (iso: string) => formatShowtime(iso).replace(', ', ' ');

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
  const [day, setDay] = useState(today);
  const [weekDay, setWeekDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selectedYear, setSelectedYear] = useState(today.slice(0, 4));
  const [customFrom, setCustomFrom] = useState(`${today.slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(today);
  const [movieId, setMovieId] = useState('');
  const [roomId, setRoomId] = useState('');
  const [showtimeId, setShowtimeId] = useState('');
  const [distributorId, setDistributorId] = useState('');
  const [ticketType, setTicketType] = useState<'' | 'STANDARD' | 'VIP' | 'COUPLE'>('');
  const [trendKind, setTrendKind] = useState<TrendKind>('column');
  const [movieKind, setMovieKind] = useState<ShareKind>('pie');
  const [roomKind, setRoomKind] = useState<ShareKind>('pie');
  const [typeKind, setTypeKind] = useState<ShareKind>('pie');
  const [reportView, setReportView] = useState<ReportView>('overview');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);

  const { from, to } =
    mode === 'day'
      ? day
        ? { from: day, to: day }
        : { from: '', to: '' }
      : mode === 'week'
        ? weekDay
          ? weekRange(weekDay)
          : { from: '', to: '' }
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

  const requestKey = [
    from,
    to,
    movieId,
    roomId,
    showtimeId,
    distributorId,
    ticketType,
    attempt,
  ].join('|');

  useEffect(() => {
    if (periodError) return;
    let active = true;
    fetchCinemaSales({ from, to, movieId, roomId, showtimeId, distributorId, ticketType })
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
        const message = extractAdminSalesErrorMessage(
          error,
          'Không thể tải báo cáo thống kê. Vui lòng thử lại.',
        );
        setResult({ key: requestKey, error: message });
      });
    return () => {
      active = false;
    };
  }, [
    periodError,
    requestKey,
    from,
    to,
    movieId,
    roomId,
    showtimeId,
    distributorId,
    ticketType,
    clearSession,
  ]);

  const current = result?.key === requestKey ? result : null;
  const report = current && 'report' in current ? current.report : null;
  const options = result && 'report' in result ? result.report.options : null;
  const movies = options?.movies ?? [];
  const rooms = options?.rooms ?? [];
  const selectedRoomName = rooms.find((r) => r.roomId === roomId)?.roomName;
  const showtimes = (options?.showtimes ?? []).filter(
    (s) =>
      (!movieId || s.movieId === movieId) && (!selectedRoomName || s.roomName === selectedRoomName),
  );

  const onlyMovie = report?.byMovie.length === 1 ? report.byMovie[0]! : null;
  const onlyRoom = report?.byRoom.length === 1 ? report.byRoom[0]! : null;
  const chosenShowtime = showtimeId ? (report?.byShowtime[0] ?? null) : null;
  const topMovie = report?.byMovie[0] ?? null;
  const ticketsLinkParams = new URLSearchParams(
    Object.entries({ from, to, movieId, roomId, showtimeId, distributorId, ticketType }).filter(
      ([, value]) => value !== '',
    ),
  );

  const changePeriod = (apply: () => void) => {
    apply();
    setShowtimeId('');
  };

  const [year, monthNumber] = month.split('-');
  const years = Array.from(
    { length: Math.max(1, Number(today.slice(0, 4)) - FIRST_YEAR + 1) },
    (_, i) => String(FIRST_YEAR + i),
  );
  const activeFilterCount = [movieId, roomId, showtimeId, distributorId, ticketType].filter(
    Boolean,
  ).length;

  return (
    <div className="admin-portal admin-sales-portal">
      <header className="admin-header admin-sales-header">
        <div>
          <h1 className="page-title">Thống kê doanh thu rạp</h1>
          <p className="page-tagline">
            Báo cáo doanh thu và lượng vé đã bán theo ngày, tuần, tháng, năm, theo phim và theo
            phòng chiếu.
          </p>
        </div>
        <Link to={`/admin/tickets?${ticketsLinkParams}`} className="btn btn-outline">
          Tra cứu vé đã bán
        </Link>
      </header>

      <form
        className="revenue-panel revenue-filters admin-report-toolbar"
        onSubmit={(e) => e.preventDefault()}
      >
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

        <div className="admin-period-controls">
          {mode === 'day' && (
            <label>
              Ngày
              <input
                type="date"
                value={day}
                onChange={(e) => changePeriod(() => setDay(e.target.value))}
              />
            </label>
          )}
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
        </div>
        <details className="admin-filter-disclosure">
          <summary
            aria-label={`Bộ lọc nâng cao${activeFilterCount ? `, ${activeFilterCount} bộ lọc đang áp dụng` : ''}`}
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" width="17" height="17" fill="none">
              <path
                d="M3 4h14l-5.3 6.1v4.4l-3.4 1.7v-6.1L3 4Z"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
            </svg>
            <span>Bộ lọc nâng cao</span>
            {activeFilterCount > 0 && (
              <span className="admin-filter-summary-values" aria-hidden="true">
                {activeFilterCount}
              </span>
            )}
            <svg
              className="admin-filter-chevron"
              aria-hidden="true"
              viewBox="0 0 20 20"
              width="16"
              height="16"
              fill="none"
            >
              <path
                d="m5 7.5 5 5 5-5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </summary>
          <div className="revenue-fields admin-advanced-fields">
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
                    {showtimeText(s.startTime)}, {roomLabel(s.roomName)}, {s.movieTitle}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Nhà phát hành
              <select value={distributorId} onChange={(e) => setDistributorId(e.target.value)}>
                <option value="">Tất cả nhà phát hành</option>
                {(report?.options.distributors ?? []).map((item) => (
                  <option key={item.distributorId} value={item.distributorId}>
                    {item.distributorName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Loại vé
              <select
                value={ticketType}
                onChange={(e) => setTicketType(e.target.value as typeof ticketType)}
              >
                <option value="">Tất cả loại vé</option>
                <option value="STANDARD">Thường</option>
                <option value="VIP">VIP</option>
                <option value="COUPLE">Đôi</option>
              </select>
            </label>
            {activeFilterCount > 0 && (
              <button
                type="button"
                className="btn btn-quiet admin-icon-button"
                aria-label="Xóa bộ lọc nâng cao"
                title="Xóa bộ lọc nâng cao"
                onClick={() => {
                  setMovieId('');
                  setRoomId('');
                  setShowtimeId('');
                  setDistributorId('');
                  setTicketType('');
                }}
              >
                <TrashIcon />
                Xóa bộ lọc nâng cao
              </button>
            )}
          </div>
        </details>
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
          <section className="admin-statistics-summary" aria-label="Tổng quan doanh thu rạp">
            <p className="revenue-period admin-statistics-period">
              Kỳ báo cáo:{' '}
              {report.from === report.to
                ? displayDate(report.from)
                : `${displayDate(report.from)} - ${displayDate(report.to)}`}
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

          <nav className="admin-report-nav" aria-label="Các báo cáo doanh thu">
            {REPORT_VIEWS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`portal-tab-btn ${reportView === item.key ? 'is-active' : ''}`}
                aria-pressed={reportView === item.key}
                onClick={() => setReportView(item.key)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {report.totals.tickets === 0 && (
            <p className="distributor-note" role="status">
              Không có doanh số trong kỳ này.
            </p>
          )}

          {report.totals.tickets > 0 && (
            <>
              {(reportView === 'dates' ||
                (reportView === 'overview' && report.from !== report.to)) && (
                <TrendChart
                  title="Diễn biến doanh thu"
                  points={trendPoints(report, today)}
                  kind={trendKind}
                  onKind={setTrendKind}
                />
              )}

              {(reportView === 'overview' ||
                reportView === 'movies' ||
                reportView === 'rooms' ||
                reportView === 'types') && (
                <div className="revenue-grid admin-statistics-share-grid">
                  {(reportView === 'overview' || reportView === 'movies') && !onlyMovie && (
                    <ShareChart
                      title="Tỷ trọng theo phim"
                      slices={movieSlices(report)}
                      kind={movieKind}
                      onKind={setMovieKind}
                    />
                  )}
                  {(reportView === 'overview' || reportView === 'rooms') && !onlyRoom && (
                    <ShareChart
                      title="Tỷ trọng theo phòng chiếu"
                      slices={roomSlices(report)}
                      kind={roomKind}
                      onKind={setRoomKind}
                    />
                  )}
                  {(reportView === 'overview' || reportView === 'types') && (
                    <ShareChart
                      title="Theo loại vé"
                      slices={ticketTypeSlices(report)}
                      kind={typeKind}
                      onKind={setTypeKind}
                    />
                  )}
                </div>
              )}

              {(reportView === 'overview' || reportView === 'movies' || reportView === 'rooms') && (
                <div className="revenue-grid">
                  {(reportView === 'overview' || reportView === 'movies') && (
                    <RevenueBreakdown
                      title="Bảng xếp hạng phim bán chạy theo số vé"
                      labelHeading="Phim"
                      rows={report.byMovie.map((m, idx) => ({
                        ...m,
                        key: m.movieId,
                        label: `#${idx + 1} ${m.title}`,
                      }))}
                    />
                  )}
                  {(reportView === 'overview' || reportView === 'rooms') && (
                    <RevenueBreakdown
                      title="Doanh thu theo phòng chiếu"
                      labelHeading="Phòng chiếu"
                      rows={report.byRoom.map((r) => ({
                        ...r,
                        key: r.roomId,
                        label: roomLabel(r.roomName),
                      }))}
                    />
                  )}
                </div>
              )}

              {(reportView === 'overview' ||
                reportView === 'dates' ||
                reportView === 'showtimes') && (
                <div className="revenue-grid">
                  {(reportView === 'dates' ||
                    (reportView === 'overview' && report.from !== report.to)) && (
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
                  {(reportView === 'overview' || reportView === 'showtimes') && !chosenShowtime && (
                    <RevenueBreakdown
                      title="Theo suất chiếu"
                      labelHeading="Suất chiếu"
                      pageSize={SHOWTIME_PAGE_SIZE}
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
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function TrashIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none">
      <path
        d="M4 6h12m-10.5 0 .7 10h7.6l.7-10M8 6V4h4v2m-3 3v4m2-4v4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
