import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { SaleReturn } from '../models/SaleReturn.js';
import { REFUND_METHODS } from '../models/SaleReturn.js';
import { recordAudit } from '../services/audit.js';
import { createReturn, quoteReturn, toPublicReturn } from '../services/returns.js';
import { notFound } from '../utils/errors.js';
import { dateRangeSchema, escapeRegex, idempotencyKeySchema, objectIdSchema, quantitySchema } from '../utils/schemas.js';

const PAGE_SIZE = 50;

const items = z
  .array(z.strictObject({ productId: objectIdSchema, quantity: quantitySchema, restock: z.boolean() }))
  .min(1, 'Choose at least one item to return')
  .max(200)
  .refine((lines) => new Set(lines.map((l) => l.productId)).size === lines.length, 'Each product only once');

const quoteSchema = z.strictObject({ saleId: objectIdSchema, items });

const returnSchema = z.strictObject({
  idempotencyKey: idempotencyKeySchema,
  saleId: objectIdSchema,
  items,
  reason: z.string().trim().min(3, 'Write why the goods came back').max(200),
  refundMethod: z.enum(REFUND_METHODS),
});

const listSchema = z.object({
  search: z.string().trim().max(60).default(''),
  ...dateRangeSchema,
  page: z.coerce.number().int().min(1).default(1),
});

export const returnRoutes = Router();
returnRoutes.use(requirePermission('returns:create'));

returnRoutes.get('/', async (req, res) => {
  const { search, from, to, page } = listSchema.parse(req.query);
  const filter: Record<string, unknown> = {};
  if (from || to) filter.createdAt = { ...(from && { $gte: new Date(from) }), ...(to && { $lt: new Date(to) }) };
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ returnNumber: pattern }, { billNumber: pattern }, { customerName: pattern }];
  }
  const [returns, total] = await Promise.all([
    SaleReturn.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE),
    SaleReturn.countDocuments(filter),
  ]);
  res.json({ returns: returns.map(toPublicReturn), total, page, pageSize: PAGE_SIZE });
});

returnRoutes.post('/quote', async (req, res) => {
  const { saleId, items } = quoteSchema.parse(req.body);
  res.json({ quote: await quoteReturn(saleId, items) });
});

returnRoutes.get('/:id', async (req, res) => {
  const saleReturn = await SaleReturn.findById(objectIdSchema.parse(req.params.id));
  if (!saleReturn) throw notFound('Return');
  res.json({ return: toPublicReturn(saleReturn) });
});

returnRoutes.post('/', async (req, res) => {
  const input = returnSchema.parse(req.body);
  const { saleReturn, replayed } = await createReturn(input, req.auth!);
  if (!replayed) {
    await recordAudit(req, {
      action: 'return.create',
      entityType: 'return',
      entityId: String(saleReturn._id),
      details: {
        returnNumber: saleReturn.returnNumber,
        billNumber: saleReturn.billNumber,
        refundPaise: saleReturn.refundPaise,
        refundMethod: saleReturn.refundMethod,
        reason: saleReturn.reason,
      },
    });
  }
  res.status(replayed ? 200 : 201).json({ return: toPublicReturn(saleReturn), replayed });
});
