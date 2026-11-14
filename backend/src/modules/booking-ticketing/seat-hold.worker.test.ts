import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { SeatHoldExpiryWorker } from './seat-hold.worker.js';

test('expiry worker does not overlap sweeps and stop drains the running operation', async () => {
  let count = 0;
  let active = 0;
  let maximum = 0;
  const worker = new SeatHoldExpiryWorker(
    {
      storageReady: async () => true,
      async expireHolds() {
        count++;
        active++;
        maximum = Math.max(maximum, active);
        await delay(35);
        active--;
        return 0;
      },
    },
    10,
  );
  worker.start();
  worker.start();
  await delay(85);
  await worker.stop();
  const stoppedCount = count;
  await delay(40);
  assert.ok(count >= 1);
  assert.equal(maximum, 1);
  assert.equal(active, 0);
  assert.equal(count, stoppedCount);
});

test('worker reports absent migrations without running a sweep', async () => {
  const errors: string[] = [];
  let swept = false;
  const worker = new SeatHoldExpiryWorker(
    {
      storageReady: async () => false,
      expireHolds: async () => {
        swept = true;
        return 0;
      },
    },
    10,
    (code) => errors.push(code),
  );
  worker.start();
  await delay(30);
  await worker.stop();
  assert.deepEqual(errors, ['STORAGE_NOT_MIGRATED']);
  assert.equal(swept, false);
});

test('worker contains a failed sweep and stops cleanly', async () => {
  const errors: string[] = [];
  const worker = new SeatHoldExpiryWorker(
    {
      storageReady: async () => true,
      expireHolds: async () => {
        throw new Error('internal detail');
      },
    },
    10,
    (code) => errors.push(code),
  );
  worker.start();
  await delay(30);
  await worker.stop();
  assert.deepEqual(errors, ['SWEEP_FAILED']);
});
