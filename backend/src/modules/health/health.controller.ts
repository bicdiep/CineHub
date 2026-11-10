import type { RequestHandler } from 'express';

import type { HealthService } from './health.service.js';

export class HealthController {
  constructor(private readonly service: HealthService) {}

  getHealth: RequestHandler = (_request, response) => {
    response.json({ data: this.service.getStatus() });
  };

  getReadiness: RequestHandler = async (_request, response) => {
    const readiness = await this.service.checkReadiness();
    response.json({ data: readiness });
  };
}
