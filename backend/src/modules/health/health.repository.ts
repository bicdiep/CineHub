import type { Pool } from 'pg';

export interface HealthRepository {
  checkDatabase(): Promise<void>;
}

export class PgHealthRepository implements HealthRepository {
  constructor(private readonly pool: Pool) {}

  async checkDatabase(): Promise<void> {
    await this.pool.query('SELECT 1');
  }
}
