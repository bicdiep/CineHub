import type { CSSProperties, ReactNode } from 'react';

/**
 * Loading placeholders (design_rules.md: every screen needs a loading state).
 * The shapes mimic the loaded screen so the page does not jump when the data arrives.
 * Screen readers get one status message; the decorative blocks are hidden from them.
 */
export function SkeletonRegion({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className} role="status" aria-busy="true">
      <span className="visually-hidden">{label}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

export function SkeletonBlock({
  width,
  height,
  className = '',
  style,
}: {
  width?: string;
  height?: string;
  className?: string;
  style?: CSSProperties;
}) {
  return <span className={`skeleton ${className}`.trim()} style={{ width, height, ...style }} />;
}

/** A few text lines; the last one is shorter, like a real paragraph. */
export function SkeletonText({ lines = 3 }: { lines?: number }) {
  return (
    <div className="skeleton-text">
      {Array.from({ length: lines }, (_, i) => (
        <SkeletonBlock key={i} width={i === lines - 1 && lines > 1 ? '60%' : '100%'} />
      ))}
    </div>
  );
}

/** Same grid and card shape as the movie lists on the home and search pages. */
export function MovieGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <ul className="movie-grid">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="movie-card skeleton-card">
          <span className="movie-card-poster skeleton" />
          <div className="movie-card-body">
            <SkeletonBlock height="1.25rem" width="80%" className="skeleton-gap" />
            <SkeletonBlock width="55%" className="skeleton-gap" />
            <SkeletonBlock width="70%" className="skeleton-gap" />
            <div className="movie-card-actions">
              <SkeletonBlock height="var(--touch-target-min)" width="6rem" />
              <SkeletonBlock height="var(--touch-target-min)" width="6rem" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Poster on one side, text on the other: movie details and the e-ticket. */
export function SkeletonDetail() {
  return (
    <div className="skeleton-detail">
      <span className="skeleton skeleton-poster" />
      <div className="skeleton-detail-body">
        <SkeletonBlock height="2rem" width="70%" />
        <SkeletonBlock width="45%" />
        <SkeletonText lines={4} />
        <SkeletonBlock height="var(--btn-height-lg)" width="12rem" />
      </div>
    </div>
  );
}

/** A stack of full-width rows: showtimes, booking history, payment methods. */
export function SkeletonRows({ rows = 3, height = '4.5rem' }: { rows?: number; height?: string }) {
  return (
    <div className="skeleton-rows">
      {Array.from({ length: rows }, (_, i) => (
        <SkeletonBlock key={i} height={height} className="skeleton-row" />
      ))}
    </div>
  );
}

/** A grid of small squares standing for the seats of the room. */
export function SeatMapSkeleton({ cols = 8, rows = 6 }: { cols?: number; rows?: number }) {
  return (
    <div className="skeleton-seatmap">
      <SkeletonBlock height="1.5rem" className="skeleton-screen" />
      <div className="skeleton-seat-grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {Array.from({ length: cols * rows }, (_, i) => (
          <span key={i} className="skeleton skeleton-seat" />
        ))}
      </div>
    </div>
  );
}
