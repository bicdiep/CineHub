import assert from 'node:assert/strict';
import { test } from 'node:test';
import { showtimeNotificationMessage } from './showtime-notification.js';

test('scheduling notices identify the film, room and Vietnam date across UTC midnight', () => {
  const showtime = { movieTitle: 'Phim A', roomName: 'R1', startTime: '2026-12-13T17:00:00Z' };
  assert.equal(
    showtimeNotificationMessage(showtime, 'UPDATE'),
    'Suất chiếu phim “Phim A” ngày 14/12/2026 lúc 00:00, phòng R1 đã được cập nhật.',
  );
  assert.equal(
    showtimeNotificationMessage(showtime, 'CANCEL', 'Bảo trì'),
    'Suất chiếu phim “Phim A” ngày 14/12/2026 lúc 00:00, phòng R1 đã bị hủy. Lý do: Bảo trì. Yêu cầu đã trở về trạng thái đã chấp nhận.',
  );
});
