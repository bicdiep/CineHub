import test from 'node:test';
import assert from 'node:assert/strict';
import { HealthService } from './health.service.js';
import type { HealthRepository } from './health.repository.js';

test('HealthService.getStatus returns ok', () => {
  const mockRepo = {} as HealthRepository;
  const service = new HealthService(mockRepo);

  const result = service.getStatus();
  assert.deepEqual(result, { status: 'ok' });
});

test('HealthService.checkReadiness returns ready when database check succeeds', async () => {
  let dbChecked = false;
  const mockRepo: HealthRepository = {
    async checkDatabase(): Promise<void> {
      dbChecked = true;
    },
  };
  const service = new HealthService(mockRepo);

  const result = await service.checkReadiness();
  assert.equal(dbChecked, true);
  assert.deepEqual(result, { status: 'ready' });
});

test('HealthService.checkReadiness throws when database check fails', async () => {
  const mockRepo: HealthRepository = {
    async checkDatabase(): Promise<void> {
      throw new Error('Database connection failed');
    },
  };
  const service = new HealthService(mockRepo);

  await assert.rejects(async () => {
    await service.checkReadiness();
  }, /Database connection failed/);
});
