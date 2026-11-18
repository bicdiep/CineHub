const TIME_ZONE = 'Asia/Ho_Chi_Minh';

/** NFR10: `110.000 đ` — period as thousands separator, amounts arrive as BIGINT strings. */
export function formatVnd(amount: string): string {
  return `${new Intl.NumberFormat('vi-VN').format(BigInt(amount))} đ`;
}

/** NFR10: `19:30 · 16/11/2026` (24-hour time, DD/MM/YYYY), always in Vietnam time. */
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
  return `${get('hour')}:${get('minute')} · ${get('day')}/${get('month')}/${get('year')}`;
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
