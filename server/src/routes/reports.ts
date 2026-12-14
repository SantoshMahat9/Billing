import { Router } from 'express';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { requirePermission } from '../middleware/auth.js';
import { discountReport, productReport, salesReport, stockReport, supplierReport } from '../services/reports.js';

const MAX_DAYS = 3 * 366;

const periodSchema = z
  .object({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
  })
  .transform(({ from, to }) => ({ from: new Date(from), to: new Date(to) }))
  .refine(({ from, to }) => to > from, 'The end date must be after the start date')
  .refine(({ from, to }) => to.getTime() - from.getTime() <= MAX_DAYS * 86_400_000, 'Choose at most 3 years');

export function reportRoutes(env: Env): Router {
  const router = Router();
  router.use(requirePermission('reports:view'));
  const period = (query: unknown) => ({ ...periodSchema.parse(query), timeZone: env.SHOP_TIMEZONE });

  router.get('/sales', async (req, res) => {
    const { groupBy } = z.object({ groupBy: z.enum(['day', 'month']).default('day') }).parse(req.query);
    res.json(await salesReport(period(req.query), groupBy));
  });

  router.get('/products', async (req, res) => {
    res.json(await productReport(period(req.query)));
  });

  router.get('/stock', async (req, res) => {
    const { low } = z.object({ low: z.enum(['0', '1']).default('0') }).parse(req.query);
    res.json(await stockReport(low === '1'));
  });

  router.get('/discounts', async (req, res) => {
    res.json(await discountReport(period(req.query)));
  });

  router.get('/suppliers', async (req, res) => {
    res.json(await supplierReport(period(req.query)));
  });

  return router;
}
