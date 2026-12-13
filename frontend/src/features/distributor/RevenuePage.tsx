import { useEffect, useState } from 'react';
import { Link } from '../../app/Link.js';
import { navigate } from '../../app/router.js';
import { formatShowtime, formatVnd, roomLabel } from '../../shared/utils/format.js';
import { useAuth } from '../auth/AuthContext.js';
import { DistributorStatusNotice } from '../auth/StatusNotice.js';
import { extractDistributorErrorMessage, isSessionExpiredError } from './distributorApi.js';
import { RevenueBreakdown } from './RevenueBreakdown.js';
import { ShareChart, TrendChart } from './RevenueCharts.js';
import type { ShareKind, TrendKind } from './RevenueCharts.js';
import { MAX_COLORS, movieSlices, ticketTypeSlices, trendPoints } from './revenueSlices.js';
import { fetchRevenue } from './revenueApi.js';
import type { RevenueReport } from './revenueApi.js';

type PeriodMode = 'day' | 'month' | 'custom';

const MODES: { key: PeriodMode; label: string }[] = [
  { key: 'day', label: 'Theo ngày' },
  { key: 'month', label: 'Theo tháng' },
  { key: 'custom', label: 'Tuỳ chọn' },
];

const FIRST_YEAR = 2026;
const SHOWTIME_PAGE_SIZE = 10;

/** Today as `YYYY-MM-DD` in Vietnam time, whatever the browser's time zone. */
const vietnamToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

/** NFR10: `2026-12-07` -> `07/12/2026`. */
const displayDate = (isoDate: string) => isoDate.split('-').reverse().join('/');

/** `14:00 08/12/2026`: this page writes showtimes without the middle dot. */
const showtimeText = (iso: string) => formatShowtime(iso).replace(' · ', ' ');

/** `2026-02` -> its first and last day. */
function monthRange(month: string): { from: string; to: string } {
  const [year, m] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year!, m!, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${lastDay}` };
}

type Result = { key: string } & ({ report: RevenueReport } | { error: string });

/** UC14 View Film Revenue: sales of the signed-in distributor's own films. */
export function RevenuePage() {
  const { session, clearSession } = useAuth();
  const status = session?.distributorStatus;
  const locked = status !== 'ACTIVE';

  const [today] = useState(vietnamToday);
  const [mode, setMode] = useState<PeriodMode>('month');
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [customFrom, setCustomFrom] = useState(`${today.slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(today);
  const [movieId, setMovieId] = useState('');
  const [showtimeId, setShowtimeId] = useState('');
  // Held here so the chosen chart types survive a change of filters.
  const [trendKind, setTrendKind] = useState<TrendKind>('column');
  const [movieKind, setMovieKind] = useState<ShareKind>('pie');
  const [typeKind, setTypeKind] = useState<ShareKind>('pie');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);

  const { from, to } =
    mode === 'day'
      ? { from: day, to: day }
      : mode === 'month'
        ? monthRange(month)
        : { from: customFrom, to: customTo };
  // UC14 A2: ask to choose again instead of calling the server.
  const periodError =
    !from || !to
      ? 'Vui lòng chọn đầy đủ ngày.'
      : from > to
        ? 'Ngày bắt đầu phải trước hoặc trùng ngày kết thúc. Vui lòng chọn lại.'
        : '';
  const requestKey = [from, to, movieId, showtimeId, attempt].join('|');

  useEffect(() => {
    if (locked || periodError) return;
    let active = true;
    fetchRevenue({ from, to, movieId, showtimeId })
      .then((report) => {
        if (active) setResult({ key: requestKey, report });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isSessionExpiredError(error)) {
          clearSession();
          navigate(`/login?next=${encodeURIComponent('/distributor/revenue')}`, true);
          return;
        }
        setResult({
          key: requestKey,
          error: extractDistributorErrorMessage(
            error,
            'Không thể tải doanh thu. Vui lòng thử lại.',
          ),
        });
      });
    return () => {
      active = false;
    };
  }, [locked, periodError, requestKey, from, to, movieId, showtimeId, clearSession]);

  const current = result?.key === requestKey ? result : null;
  const report = current && 'report' in current ? current.report : null;
  // The filter choices of the previous answer stay on screen while the next one loads.
  const options = result && 'report' in result ? result.report.options : null;
  const movies = options?.movies ?? [];
  const showtimes = (options?.showtimes ?? []).filter((s) => !movieId || s.movieId === movieId);

  // A film or showtime that is the only one in the figures is named once, next to the period.
  const onlyMovie = report?.byMovie.length === 1 ? report.byMovie[0]! : null;
  const chosenShowtime = showtimeId ? (report?.byShowtime[0] ?? null) : null;

  /** A showtime belongs to the old period, so changing the period clears that filter. */
  const changePeriod = (apply: () => void) => {
    apply();
    setShowtimeId('');
  };

  const [year, monthNumber] = month.split('-');
  const years = Array.from(
    { length: Number(today.slice(0, 4)) - FIRST_YEAR + 1 },
    (_, i) => FIRST_YEAR + i,
  );

  return (
    <div className="distributor-portal">
      <header className="portal-header portal-command-bar">
        <div className="portal-command-title">
          <h1 className="page-title">Doanh thu phim</h1>
          <p className="page-tagline">Vé đã thanh toán của các phim do bạn phát hành.</p>
        </div>
        <Link to="/distributor" className="btn btn-outline">
          Về hồ sơ phim
        </Link>
      </header>

      {status && status !== 'ACTIVE' && <DistributorStatusNotice status={status} />}

      {!locked && (
        <>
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
              {mode === 'month' && (
                <>
                  <label>
                    Tháng
                    <select
                      value={monthNumber}
                      onChange={(e) => changePeriod(() => setMonth(`${year}-${e.target.value}`))}
                    >
                      {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map(
                        (m) => (
                          <option key={m} value={m}>
                            Tháng {Number(m)}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  <label>
                    Năm
                    <select
                      value={year}
                      onChange={(e) =>
                        changePeriod(() => setMonth(`${e.target.value}-${monthNumber}`))
                      }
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
                  {movies.map((movie) => (
                    <option key={movie.movieId} value={movie.movieId}>
                      {movie.title}
                    </option>
                  ))}
                  {/* Keeps the chosen film selected when the new period has no sale of it. */}
                  {movieId && !movies.some((m) => m.movieId === movieId) && (
                    <option value={movieId}>Phim đã chọn</option>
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
              Đang tải doanh thu…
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
              <section aria-label="Tổng doanh thu trong kỳ">
                <p className="revenue-period">
                  Kỳ báo cáo:{' '}
                  {report.from === report.to
                    ? displayDate(report.from)
                    : `${displayDate(report.from)} – ${displayDate(report.to)}`}
                  {onlyMovie && `, phim ${onlyMovie.title}`}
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
                </dl>
              </section>

              {report.totals.tickets === 0 && (
                <p className="distributor-note" role="status">
                  Không có doanh số trong kỳ này.
                </p>
              )}

              {report.totals.tickets > 0 && (
                <>
                  {/* One day has no course over time to draw. */}
                  {report.from !== report.to && (
                    <TrendChart
                      title="Diễn biến doanh thu"
                      points={trendPoints(report, today)}
                      kind={trendKind}
                      onKind={setTrendKind}
                    />
                  )}
                  <div className="revenue-grid">
                    {/* A split by film says nothing when only one film is in the figures. */}
                    {!onlyMovie && (
                      <ShareChart
                        title="Theo phim"
                        slices={movieSlices(report)}
                        kind={movieKind}
                        onKind={setMovieKind}
                      />
                    )}
                    <ShareChart
                      title="Theo loại vé"
                      slices={ticketTypeSlices(report)}
                      kind={typeKind}
                      onKind={setTypeKind}
                    />
                  </div>
                  {/* The chart folds the smaller films together, so their figures are listed. */}
                  {report.byMovie.length > MAX_COLORS && (
                    <RevenueBreakdown
                      title="Tất cả phim"
                      labelHeading="Phim"
                      rows={report.byMovie.map((m) => ({ ...m, key: m.movieId, label: m.title }))}
                    />
                  )}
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
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
