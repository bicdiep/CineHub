import type { NextFunction, Request, Response } from 'express';
import type { ApprovalService } from './approval.service.js';

/**
 * SAD v1.1 §4.4.2: HTTP controller for Administrator distributor and film approvals (UC15, UC16).
 */
export class ApprovalController {
  constructor(private readonly service: ApprovalService) {}

  listDistributors = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json(await this.service.listDistributors(req.query));
    } catch (error) {
      next(error);
    }
  };

  getDistributor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json({ data: await this.service.getDistributor(req.params.id) });
    } catch (error) {
      next(error);
    }
  };

  reviewDistributor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json({
        data: await this.service.reviewDistributor(req.auth!.userId, req.params.id, req.body),
      });
    } catch (error) {
      next(error);
    }
  };

  listMovies = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json(await this.service.listMovies(req.query));
    } catch (error) {
      next(error);
    }
  };

  getMovie = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json({ data: await this.service.getMovie(req.params.id) });
    } catch (error) {
      next(error);
    }
  };

  reviewMovie = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json({
        data: await this.service.reviewMovie(req.auth!.userId, req.params.id, req.body),
      });
    } catch (error) {
      next(error);
    }
  };
}
