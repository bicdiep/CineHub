import assert from 'node:assert/strict';
import { test } from 'node:test';
import { showtimeChangeWarning } from '../src/features/admin/showtimeChangeMessages.js';

test('A5: missing or null details still give a useful stale-form warning', () => {
  for (const details of [undefined, null, {}])
    assert.match(showtimeChangeWarning('SHOWTIME_CHANGED', details), /đã thay đổi.*mở lại/);
});
test('A5: preserve the message from the HTTP error body', () => {
  const message = 'Suất chiếu đã thay đổi hoặc bị hủy. Vui lòng tải lại dữ liệu.';
  assert.equal(showtimeChangeWarning('SHOWTIME_CHANGED', { message }), message);
});
test('A2: held and sold counts remain visible without a server message', () => {
  assert.match(
    showtimeChangeWarning('SHOWTIME_HAS_SEATS', { held: 2, sold: 3 }),
    /2 ghế đang giữ, 3 ghế đã bán/,
  );
});
test('A2: seat counts win over a generic server message', () => {
  assert.match(
    showtimeChangeWarning('SHOWTIME_HAS_SEATS', { held: 1, sold: 4, message: 'Changed' }),
    /1 ghế đang giữ, 4 ghế đã bán/,
  );
});
test('A2: absent or malformed counts never produce undefined/NaN in the UI', () => {
  assert.match(
    showtimeChangeWarning('SHOWTIME_HAS_SEATS', undefined),
    /0 ghế đang giữ, 0 ghế đã bán/,
  );
  assert.match(
    showtimeChangeWarning('SHOWTIME_HAS_SEATS', { held: -1, sold: 'bad' }),
    /0 ghế đang giữ, 0 ghế đã bán/,
  );
});
test('A3: missing message uses a Vietnamese started-showtime warning', () => {
  assert.match(showtimeChangeWarning('SHOWTIME_STARTED', undefined), /đã bắt đầu/);
});
test('A5: malformed server message still gives the stale-form recovery instruction', () => {
  assert.match(showtimeChangeWarning('SHOWTIME_CHANGED', { message: 42 }), /đã thay đổi.*mở lại/);
});
