import { ApiError } from '../../shared/api/http.js';

const MESSAGES: Record<string, string> = {
  HOLD_EXPIRED: 'Thời gian giữ ghế đã hết. Ghế đã được nhả, vui lòng chọn lại.',
  HOLD_NOT_ACTIVE: 'Đơn giữ ghế này đã được xử lý. Vui lòng chọn lại ghế nếu bạn muốn đặt tiếp.',
  HOLD_NOT_FOUND: 'Không tìm thấy đơn giữ ghế này.',
  SHOWTIME_UNAVAILABLE: 'Suất chiếu không còn khả dụng. Ghế đã được nhả.',
  BOOKING_NOT_FOUND: 'Không tìm thấy đơn vé này.',
  NETWORK_ERROR: 'Mất kết nối tới máy chủ. Vui lòng thử lại; hệ thống không tính tiền hai lần.',
};

export const errorCode = (error: unknown) => (error instanceof ApiError ? error.code : 'UNKNOWN');
export const isUnauthenticated = (error: unknown) =>
  error instanceof ApiError && (error.status === 401 || error.code === 'CSRF_INVALID');
export const errorMessage = (error: unknown) =>
  MESSAGES[errorCode(error)] ?? 'Đã có lỗi xảy ra. Vui lòng thử lại sau.';
