import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasOverlap, nearestFreeStarts } from './conflict.policy.js';
import {
  batchSchema,
  calendarDate,
  databaseId,
  draftSchema,
  vietnamIso,
} from './scheduling.types.js';

test('UC27: occupied intervals are half-open; cleaning boundary and different rooms', () => {
  const slot = { roomId: '1', start: 100, end: 235 };
  assert.equal(hasOverlap(slot, { roomId: '1', start: 234, end: 300 }), true);
  assert.equal(hasOverlap(slot, { roomId: '1', start: 235, end: 300 }), false);
  assert.equal(hasOverlap(slot, { roomId: '2', start: 100, end: 235 }), false);
  assert.equal(hasOverlap(slot, { roomId: '1', start: 0, end: 100 }), false);
});
test('UC27: nearest starts avoid all occupied intervals and batch siblings', () => {
  const minute = 60000;
  const candidate = { roomId: '1', start: 120 * minute, end: 180 * minute };
  const slots = [
    { roomId: '1', start: 100 * minute, end: 160 * minute },
    { roomId: '1', start: 190 * minute, end: 240 * minute },
    { roomId: '2', start: 0, end: 1e12 },
  ];
  const starts = nearestFreeStarts(candidate, slots, 0);
  assert.ok(starts.length > 0 && starts.length <= 3);
  for (const start of starts)
    assert.ok(!slots.some((s) => hasOverlap({ ...candidate, start, end: start + 60 * minute }, s)));
  assert.equal(starts[0], 40 * minute);
});
test('strict input rejects timezone-less timestamps, unknown fields, invalid dates and bigint overflow', () => {
  assert.equal(databaseId.safeParse('abc').success, false);
  assert.equal(databaseId.safeParse('9223372036854775808').success, false);
  assert.equal(calendarDate.safeParse('2027-02-30').success, false);
  assert.equal(
    draftSchema.safeParse({ movieId: '1', roomId: '1', startTime: '2027-01-01T18:00:00' }).success,
    false,
  );
  assert.equal(batchSchema.safeParse({ drafts: [], createdBy: '1' }).success, false);
  assert.equal(vietnamIso('2027-01-01T18:00:00Z').slice(0, 10), '2027-01-02');
});
