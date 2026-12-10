export const missingShowtimeVersionWarning =
  'Không có phiên bản suất chiếu. Đóng biểu mẫu rồi mở lại.';

/** ApiError.message is the error code; the HTTP error body is kept in details. */
export function showtimeChangeWarning(
  code: string,
  details: Record<string, unknown> | null | undefined,
): string {
  const data = details ?? {};
  if (code === 'SHOWTIME_HAS_SEATS') {
    const count = (value: unknown) =>
      typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
    return `Không thể sửa hoặc hủy: ${count(data.held)} ghế đang giữ, ${count(data.sold)} ghế đã bán. Đóng biểu mẫu rồi tải lại lịch để kiểm tra.`;
  }
  if (typeof data.message === 'string' && data.message.trim()) return data.message;
  return code === 'SHOWTIME_STARTED'
    ? 'Suất chiếu đã bắt đầu, không thể sửa hoặc hủy. Đóng biểu mẫu rồi tải lại lịch để kiểm tra.'
    : 'Suất chiếu đã thay đổi hoặc bị hủy. Đóng biểu mẫu rồi mở lại.';
}
