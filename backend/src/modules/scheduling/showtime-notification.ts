/** Human-readable local time; stable even when the API server uses UTC. */
export function showtimeNotificationMessage(
  showtime: { movieTitle: string; roomName: string; startTime: string },
  change: 'UPDATE' | 'CANCEL',
  reason?: string,
): string {
  const start = new Date(showtime.startTime);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hourCycle: 'h23',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(start);
  const value = (name: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === name)!.value;
  const time = `${value('day')}/${value('month')}/${value('year')} lúc ${value('hour')}:${value('minute')}`;
  const summary = `Suất chiếu phim “${showtime.movieTitle}” ngày ${time}, phòng ${showtime.roomName}`;
  const reasonText = reason?.trim() ?? '';
  const punctuation = /[.!?…]$/.test(reasonText) ? '' : '.';
  return change === 'UPDATE'
    ? `${summary} đã được cập nhật.`
    : `${summary} đã bị hủy. Lý do: ${reasonText}${punctuation} Yêu cầu đã trở về trạng thái đã chấp nhận.`;
}
