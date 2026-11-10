import type { HealthRepository } from './health.repository.js';

export class HealthService {
  constructor(private readonly repository: HealthRepository) {}

  getStatus(): { status: 'ok' } {
    return { status: 'ok' };
  }

  async checkReadiness(): Promise<{ status: 'ready' }> {
    await this.repository.checkDatabase();
    return { status: 'ready' };
  }
}
