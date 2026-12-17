import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { ApprovalAuthGuards } from './approval.routes.js';
import type { Page, PageRequest } from './approval.types.js';
import { vietnamIso } from '../scheduling/scheduling.types.js';

const querySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    size: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

/** Owner is always the authenticated user, never a query/body parameter. */
export function createDistributorNotificationsRouter(pool: Pool, auth: ApprovalAuthGuards): Router {
  const router = Router();
  router.get(
    '/distributor/notifications',
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
    auth.authenticate,
    auth.requireRole('DISTRIBUTOR'),
    async (req, res, next) => {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success || Object.values(req.query).some((value) => typeof value !== 'string')) {
        res
          .status(400)
          .json({ error: { code: 'VALIDATION_ERROR', message: 'Bộ lọc thông báo không hợp lệ.' } });
        return;
      }
      const { page, size }: PageRequest = parsed.data;
      try {
        const result = await pool.query<{
          total: string;
          items: {
            id: string;
            type: string;
            message: string;
            created_at: string;
            is_read: boolean;
          }[];
        }>(
          `WITH owned AS MATERIALIZED (
            SELECT id, type, message, created_at, is_read FROM notifications WHERE user_id=$1
          ), selected AS (
            SELECT id::text, type, message, created_at, is_read FROM owned
            ORDER BY owned.id DESC LIMIT $2 OFFSET $3
          ) SELECT (SELECT count(*)::text FROM owned) AS total,
            COALESCE((SELECT jsonb_agg(selected ORDER BY selected.id::bigint DESC) FROM selected), '[]'::jsonb) AS items`,
          [req.auth!.userId, size, (page - 1) * size],
        );
        const resultPage = result.rows[0]!;
        const response: Page<{
          id: string;
          type: string;
          message: string;
          createdAt: string;
          isRead: boolean;
        }> = {
          items: resultPage.items.map((row) => ({
            id: row.id,
            type: row.type,
            message: row.message,
            createdAt: vietnamIso(row.created_at),
            isRead: row.is_read,
          })),
          page,
          size,
          totalItems: Number(resultPage.total),
        };
        res.json(response);
      } catch (error) {
        next(error);
      }
    },
  );
  return router;
}
