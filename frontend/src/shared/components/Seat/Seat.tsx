export type SeatVariant = 'STANDARD' | 'VIP' | 'COUPLE';
/** `mine` = held by this customer; `held` = held by another customer. */
export type SeatStatus = 'available' | 'selected' | 'mine' | 'held' | 'sold' | 'disabled';
export type SeatIconName =
  | 'star'
  | 'heart'
  | 'clock'
  | 'x'
  | 'seat'
  | 'lock'
  | 'ban'
  | 'aisle'
  | 'brush'
  | 'tag'
  | 'sliders'
  | 'grid'
  | 'renumber';

const STATUS_TEXT: Record<SeatStatus, string> = {
  available: 'còn trống',
  selected: 'đang chọn',
  mine: 'bạn đang giữ',
  held: 'đang được giữ',
  sold: 'đã bán',
  disabled: 'không sử dụng',
};

const ICON_PATHS: Record<SeatIconName, string> = {
  star: 'M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z',
  heart:
    'M12 21s-7.5-4.6-9.5-9.2C1 8.4 3.2 4.5 7 4.5c2 0 3.6 1.1 5 2.9 1.4-1.8 3-2.9 5-2.9 3.8 0 6 3.9 4.5 7.3C19.5 16.4 12 21 12 21z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5.2l3.5 2.1',
  x: 'M6 6l12 12M18 6L6 18',
  seat: 'M6 10V7a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3M4 11.5h16a1.5 1.5 0 0 1 1.5 1.5v3.5a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5V13a1.5 1.5 0 0 1 1.5-1.5zM6 18v2.5M18 18v2.5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z',
  ban: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8',
  aisle: 'M12 5v14M5 12h14',
  brush: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z',
  tag: 'M4 9h16M4 15h16M10 3L8 21M16 3l-2 18',
  sliders: 'M4 6h16M4 12h16M4 18h16M9 4v4M15 10v4M11 16v4',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  renumber: 'M4 7h11M4 12h16M4 17h9M17 15l3 3-3 3',
};

/** Small icons of the wireframe (star = VIP, heart = couple, clock = held, x = sold, plus admin tools). */
export function SeatIcon({ name, className }: { name: SeatIconName; className?: string }) {
  const outline = name !== 'star' && name !== 'heart';
  return (
    <svg
      className={className ? `seat-icon ${className}` : 'seat-icon'}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill={outline ? 'none' : 'currentColor'}
      stroke={outline ? 'currentColor' : 'none'}
      strokeWidth={outline ? 2.2 : 0}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

interface Props {
  label: string;
  variant: SeatVariant;
  status: SeatStatus;
  /** Accessible description of the seat type and price, e.g. "Ghế VIP, 120.000 đ". */
  description: string;
  gridRow: number;
  gridColumn: number;
  colSpan: number;
  onToggle?: () => void;
}

/**
 * Seat cell of the seating chart (docs/design_rules.md §4, wireframe 06): a checkbox that can be
 * used by touch (44 px target) and keyboard. Only available and selected seats can be toggled,
 * and only while `onToggle` is given (the chart is read-only while seats are held).
 * WCAG 1.4.1: held and sold seats show an icon instead of the label, not only another color.
 */
export function Seat({
  label,
  variant,
  status,
  description,
  gridRow,
  gridColumn,
  colSpan,
  onToggle,
}: Props) {
  const interactive = !!onToggle && (status === 'available' || status === 'selected');
  const typeIcon = variant === 'VIP' ? 'star' : variant === 'COUPLE' ? 'heart' : null;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={status === 'selected' || status === 'mine'}
      aria-disabled={!interactive || undefined}
      aria-label={`Ghế ${label}, ${description}, ${STATUS_TEXT[status]}`}
      title={`${label} · ${description} · ${STATUS_TEXT[status]}`}
      className={`seat seat-${variant.toLowerCase()} is-${status}`}
      style={{ gridRow, gridColumn: `${gridColumn} / span ${colSpan}` }}
      onClick={interactive ? onToggle : undefined}
    >
      {status === 'sold' ? (
        <SeatIcon name="x" />
      ) : status === 'held' ? (
        <SeatIcon name="clock" />
      ) : (
        <>
          {typeIcon && <SeatIcon name={typeIcon} />}
          <span className="seat-label" aria-hidden="true">
            {label}
          </span>
        </>
      )}
    </button>
  );
}
