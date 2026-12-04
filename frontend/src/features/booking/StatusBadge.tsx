import type { BookingDisplayStatus } from './bookingApi.js';

const LABEL: Record<BookingDisplayStatus, string> = {
  VALID: 'Còn hiệu lực',
  PAST: 'Đã qua',
  CANCELLED: 'Đã hủy',
};
// design_rules.md: a status is never shown by colour alone, so each one also has a symbol.
const SYMBOL: Record<BookingDisplayStatus, string> = { VALID: '✓', PAST: '●', CANCELLED: '✕' };

/** UC09 step 3: status of a booking in the history and in its details. */
export function StatusBadge({ status }: { status: BookingDisplayStatus }) {
  return (
    <span className={`status-badge status-${status.toLowerCase()}`}>
      <span aria-hidden="true">{SYMBOL[status]}</span>
      {LABEL[status]}
    </span>
  );
}
