import type { NextFunction, Request, Response } from 'express';
import type { PricingService } from './pricing.service.js';

export class PricingController {
  constructor(private readonly service: PricingService) {}

  getOverview = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.service.getPricingOverview();
      res.status(200).json({ data });
    } catch (error) {
      next(error);
    }
  };

  listHistory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const page = await this.service.listPriceHistory(req.query);
      res.status(200).json(page);
    } catch (error) {
      next(error);
    }
  };

  updateSeatTypePrice = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.service.updateSeatTypePrice(
        { userId: req.auth!.userId },
        req.params.seatType,
        req.body,
      );
      res.status(200).json({ data });
    } catch (error) {
      next(error);
    }
  };

  updatePrices = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.service.updatePrices({ userId: req.auth!.userId }, req.body);
      res.status(200).json({ data });
    } catch (error) {
      next(error);
    }
  };
}
