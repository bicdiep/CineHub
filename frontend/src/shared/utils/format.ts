const TIME_ZONE = 'Asia/Ho_Chi_Minh';

/** NFR10: `110.000 đ`, period as thousands separator, amounts arrive as BIGINT strings. */
export function formatVnd(amount: string): string {
  return `${new Intl.NumberFormat('vi-VN').format(BigInt(amount))} đ`;
}

/** NFR10: `19:30, 16/11/2026` (24-hour time, DD/MM/YYYY), always in Vietnam time. */
export function formatShowtime(iso: string): string {
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('hour')}:${get('minute')}, ${get('day')}/${get('month')}/${get('year')}`;
}

/** NFR10: `16/11/2026 19:30` (DD/MM/YYYY HH:mm), always in Vietnam time. */
export function formatViDateTime(isoTimestamp: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return isoTimestamp;
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(dt);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

/** 600000 -> `10:00`. */
export function formatCountdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

const SEAT_TYPE_LABELS: Record<string, string> = {
  STANDARD: 'Ghế thường',
  VIP: 'Ghế VIP',
  COUPLE: 'Ghế đôi',
};
export const seatTypeLabel = (code: string) => SEAT_TYPE_LABELS[code] ?? code;

/** Room names come from the database (`Demo R1`); the UI always reads `Phòng ...`. */
export const roomLabel = (name: string) => (/^phòng/i.test(name) ? name : `Phòng ${name}`);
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
