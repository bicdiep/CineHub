import { useState } from 'react';
import type { ReactNode } from 'react';
import { formatVnd } from '../../shared/utils/format.js';
import type { DonutSlice, TrendPoint } from './revenueSlices.js';

export type TrendKind = 'column' | 'line';
export type ShareKind = 'pie' | 'column';

const KIND_LABELS = {
  column: 'Biểu đồ cột',
  line: 'Biểu đồ đường',
  pie: 'Biểu đồ tròn',
} as const;

/** A small drawing of each chart type; the name stays in aria-label and the tooltip. */
function KindIcon({ kind }: { kind: keyof typeof KIND_LABELS }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {kind === 'column' && <path d="M5 20V12M12 20V5M19 20v-9" />}
      {kind === 'line' && (
        <>
          <path d="M3 3v18h18" />
          <path d="M7 15l4-5 3 3 5-6" />
        </>
      )}
      {kind === 'pie' && (
        <>
          <path d="M21 12A9 9 0 1 1 12 3v9z" />
          <path d="M15 3.5A9 9 0 0 1 20.5 9H15z" />
        </>
      )}
    </svg>
  );
}

const percent = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat('vi-VN', { notation: 'compact' });

/** Share of the whole, 0-100, computed on BIGINT amounts. */
const share = (revenue: string, total: bigint) =>
  total === 0n ? 0 : Number((BigInt(revenue) * 10000n) / total) / 100;

/** A round number at or above the largest value, so the axis reads cleanly. */
function axisMax(largest: number): number {
  if (largest <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(largest));
  return unit * [1, 2, 2.5, 4, 5, 10].find((step) => step * unit >= largest)!;
}

/** A titled panel with the buttons that change how its chart is drawn. */
function ChartPanel<K extends keyof typeof KIND_LABELS>({
  title,
  kinds,
  kind,
  onKind,
  children,
}: {
  title: string;
  kinds: K[];
  kind: K;
  onKind: (kind: K) => void;
  children: ReactNode;
}) {
  return (
    <section className="revenue-panel">
      <div className="portal-section-head">
        <h2>{title}</h2>
        <div className="portal-tabs" role="group" aria-label={`Dạng biểu đồ: ${title}`}>
          {kinds.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={kind === item}
              aria-label={KIND_LABELS[item]}
              title={KIND_LABELS[item]}
              className={`portal-tab-btn portal-tab-icon ${kind === item ? 'is-active' : ''}`}
              onClick={() => onKind(item)}
            >
              <KindIcon kind={item} />
            </button>
          ))}
        </div>
      </div>
      {children}
    </section>
  );
}

/** Revenue over time, as columns or a line. */
export function TrendChart({
  title,
  points,
  kind,
  onKind,
}: {
  title: string;
  points: TrendPoint[];
  kind: TrendKind;
  onKind: (kind: TrendKind) => void;
}) {
  const [active, setActive] = useState<string | null>(null);
  const max = axisMax(Math.max(0, ...points.map((p) => Number(p.revenue))));
  const height = (point: TrendPoint) => (Number(point.revenue) / max) * 100;
  const best = points.reduce<TrendPoint | undefined>(
    (top, p) => (!top || BigInt(p.revenue) > BigInt(top.revenue) ? p : top),
    undefined,
  );
  const shown = points.find((p) => p.key === active) ?? best;
  const labelEvery = Math.ceil(points.length / 6);

  return (
    <ChartPanel title={title} kinds={['column', 'line']} kind={kind} onKind={onKind}>
      {shown && (
        <p className="revenue-readout">
          {active ? '' : 'Cao nhất: '}
          {shown.label}: <strong>{formatVnd(shown.revenue)}</strong> ({shown.tickets} vé)
        </p>
      )}
      <div className="revenue-chart">
        <div className="revenue-axis" aria-hidden="true">
          <span>{compact.format(max)}</span>
          <span>{compact.format(max / 2)}</span>
          <span>0</span>
        </div>
        <div className="revenue-plot">
          {kind === 'line' && (
            <svg viewBox={`0 0 ${points.length} 100`} preserveAspectRatio="none" aria-hidden="true">
              <polyline points={points.map((p, i) => `${i + 0.5},${100 - height(p)}`).join(' ')} />
            </svg>
          )}
          {points.map((point) => (
            <button
              key={point.key}
              type="button"
              className="revenue-slot"
              aria-label={`${point.label}: ${formatVnd(point.revenue)}, ${point.tickets} vé`}
              onPointerEnter={() => setActive(point.key)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(point.key)}
              onBlur={() => setActive(null)}
            >
              {kind === 'column' ? (
                <span className="revenue-column" style={{ height: `${height(point)}%` }} />
              ) : (
                <span className="revenue-dot" style={{ bottom: `${height(point)}%` }} />
              )}
            </button>
          ))}
        </div>
        <div className="revenue-xlabels" aria-hidden="true">
          {points.map((point, i) => (
            <span key={point.key}>{i % labelEvery === 0 ? point.short : ''}</span>
          ))}
        </div>
      </div>
    </ChartPanel>
  );
}

function Ring({ slices, total }: { slices: DonutSlice[]; total: bigint }) {
  const drawn = slices.filter((slice) => BigInt(slice.revenue) > 0n);
  const alone = drawn.length === 1;
  return (
    <svg viewBox="0 0 42 42" aria-hidden="true">
      {drawn.map((slice, i) => {
        const start = drawn.slice(0, i).reduce((sum, s) => sum + share(s.revenue, total), 0);
        const length = share(slice.revenue, total);
        return (
          <circle
            key={slice.key}
            className={`is-color-${slice.color}`}
            cx="21"
            cy="21"
            r="16"
            pathLength={100}
            // A single slice is a plain closed ring, without a seam.
            strokeDasharray={alone ? undefined : `${Math.max(length - 0.6, 0.3)} 100`}
            strokeDashoffset={-start}
            transform="rotate(-90 21 21)"
          >
            <title>
              {`${slice.label}: ${formatVnd(slice.revenue)} (${percent.format(length)}%)`}
            </title>
          </circle>
        );
      })}
    </svg>
  );
}

/** Revenue split between films or ticket types; the legend keeps each name with its figures. */
export function ShareChart({
  title,
  slices,
  kind,
  onKind,
}: {
  title: string;
  slices: DonutSlice[];
  kind: ShareKind;
  onKind: (kind: ShareKind) => void;
}) {
  const total = slices.reduce((sum, slice) => sum + BigInt(slice.revenue), 0n);
  const largest = Math.max(1, ...slices.map((slice) => Number(slice.revenue)));
  return (
    <ChartPanel title={title} kinds={['pie', 'column']} kind={kind} onKind={onKind}>
      <div className="revenue-share">
        {kind === 'pie' ? (
          <Ring slices={slices} total={total} />
        ) : (
          <div className="revenue-bars" aria-hidden="true">
            {slices.map((slice) => (
              <span
                key={slice.key}
                className={`is-color-${slice.color}`}
                style={{ height: `${(Number(slice.revenue) / largest) * 100}%` }}
                title={`${slice.label}: ${formatVnd(slice.revenue)}`}
              />
            ))}
          </div>
        )}
        <ul className="revenue-legend">
          {slices.map((slice) => (
            <li key={slice.key}>
              <span className={`revenue-swatch is-color-${slice.color}`} aria-hidden="true" />
              <span>
                {slice.label}: <strong>{percent.format(share(slice.revenue, total))}%</strong>
              </span>
              <span className="revenue-legend-amount">
                {slice.tickets} vé, {formatVnd(slice.revenue)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </ChartPanel>
  );
}
