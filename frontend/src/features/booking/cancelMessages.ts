import { ApiError } from '../../shared/api/http.js';
import type { CancellationBlock } from './bookingApi.js';

// The UCS quotes the interface texts in English (they stand for the Vietnamese texts, NFR10).

/** UC10 A1 ("Tickets cannot be cancelled within 2 hours of the showtime") and A2. */
export function cancelBlockedMessage(block: CancellationBlock, cutoffHours: number): string {
  switch (block) {
    case 'WITHIN_CUTOFF':
      return `Không thể hủy vé trong vòng ${cutoffHours} giờ trước giờ chiếu.`;
    case 'SHOWTIME_PASSED':
      return 'Suất chiếu đã diễn ra nên không thể hủy đơn vé.';
    case 'ALREADY_CANCELLED':
      return 'Đơn vé này đã được hủy trước đó.';
  }
}

const BLOCK_BY_CODE: Record<string, CancellationBlock> = {
  CANCELLATION_WINDOW_CLOSED: 'WITHIN_CUTOFF',
  SHOWTIME_PASSED: 'SHOWTIME_PASSED',
  BOOKING_ALREADY_CANCELLED: 'ALREADY_CANCELLED',
};

/** The rule that refused the request (409), or null for any other error. */
export const blockOfError = (error: unknown): CancellationBlock | null =>
  error instanceof ApiError ? (BLOCK_BY_CODE[error.code] ?? null) : null;

/** UC10 A4: the cancellation failed and the booking was not changed. */
export const CANCEL_FAILED_MESSAGE =
  'Hủy đơn vé không thành công. Đơn vé của bạn chưa bị thay đổi. Vui lòng thử lại.';

export function cancelErrorMessage(error: unknown, cutoffHours: number): string {
  const block = blockOfError(error);
  if (block) return cancelBlockedMessage(block, cutoffHours);
  if (error instanceof ApiError) {
    if (error.code === 'BOOKING_NOT_FOUND') return 'Không tìm thấy đơn vé này.';
    if (error.code === 'NETWORK_ERROR')
      return 'Mất kết nối tới máy chủ. Vui lòng thử lại; hệ thống không hủy hay hoàn tiền hai lần.';
  }
  return CANCEL_FAILED_MESSAGE;
}
