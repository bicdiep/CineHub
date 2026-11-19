// NFR10 / design_rules.md §7: Vietnamese formats on every screen.

/** 90000 -> "90.000 đ" (period as the thousands separator). */
export function formatPrice(amount: number): string {
  return `${String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} đ`;
}

function parseIsoDate(isoDate: string): { y: number; m: number; d: number } {
  const [y, m, d] = isoDate.split('-').map(Number);
  return { y: y!, m: m!, d: d! };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-11-18" -> "18/11/2026". */
export function formatDate(isoDate: string): string {
  const { y, m, d } = parseIsoDate(isoDate);
  return `${pad(d)}/${pad(m)}/${y}`;
}

/** "2026-11-18" -> "18/11". */
export function formatDayMonth(isoDate: string): string {
  const { m, d } = parseIsoDate(isoDate);
  return `${pad(d)}/${pad(m)}`;
}

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** "2026-11-18" -> "T4" (calendar date, independent of the browser time zone). */
export function formatWeekday(isoDate: string): string {
  const { y, m, d } = parseIsoDate(isoDate);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!;
}

export function formatDuration(minutes: number): string {
  return `${minutes} phút`;
}
