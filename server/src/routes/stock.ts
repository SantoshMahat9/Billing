import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { Product } from '../models/Product.js';
import { ADJUSTMENT_TYPES, MOVEMENT_TYPES } from '../models/StockMovement.js';
import { recordAudit } from '../services/audit.js';
import { createAdjustment, listMovements } from '../services/inventory.js';
import {
  countSchema,
  dateRangeSchema,
  idempotencyKeySchema,
  objectIdSchema,
  quantitySchema,
} from '../utils/schemas.js';

const ALWAYS_REMOVES = ['damage', 'expiry', 'internal_use'];
const NEEDS_NOTE = ['correction', 'other'];

const adjustmentSchema = z
  .strictObject({
    idempotencyKey: idempotencyKeySchema,
    productId: objectIdSchema,
    reason: z.enum(ADJUSTMENT_TYPES),
    change: z.enum(['add', 'remove']).optional(),
    quantity: quantitySchema.optional(),
    countedQuantity: countSchema.optional(),
    note: z.string().trim().max(200).default(''),
  })
  .superRefine((input, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (input.reason === 'stock_count') {
      if (input.countedQuantity === undefined) issue('countedQuantity', 'Enter the quantity counted');
      return;
    }
    if (input.quantity === undefined) issue('quantity', 'Enter a quantity');
    if (ALWAYS_REMOVES.includes(input.reason) && input.change === 'add') {
      issue('change', 'This reason can only remove stock');
    }
    if (NEEDS_NOTE.includes(input.reason)) {
      if (!input.change) issue('change', 'Choose add or remove');
      if (input.note.length < 3) issue('note', 'Write why the stock is changed');
    }
  })
  .transform((input) =>
    ALWAYS_REMOVES.includes(input.reason) ? { ...input, change: 'remove' as const } : input,
  );

const listSchema = z.object({
  productId: objectIdSchema.optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  ...dateRangeSchema,
  page: z.coerce.number().int().min(1).default(1),
});

export const adjustmentRoutes = Router();
adjustmentRoutes.use(requirePermission('stock:adjust'));

adjustmentRoutes.post('/', async (req, res) => {
  const input = adjustmentSchema.parse(req.body);
  const { movement, replayed } = await createAdjustment(input, req.auth!);
  const product = (await Product.findById(movement.productId))!;
  if (!replayed) {
    await recordAudit(req, {
      action: 'stock.adjust',
      entityType: 'product',
      entityId: String(product._id),
      details: {
        productCode: product.productCode,
        reason: movement.movementType,
        quantityDelta: movement.quantityDeltaMilli / 1000,
        stockAfter: product.stockMilli / 1000,
        ...(movement.note && { note: movement.note }),
      },
    });
  }
  res.status(replayed ? 200 : 201).json({
    movement: { id: String(movement._id), type: movement.movementType, quantity: movement.quantityDeltaMilli / 1000 },
    stock: product.stockMilli / 1000,
    replayed,
  });
});

// The stock history. Owner and manager only, like adjustments.
export const movementRoutes = Router();
movementRoutes.use(requirePermission('stock:adjust'));

movementRoutes.get('/', async (req, res) => {
  res.json(await listMovements(listSchema.parse(req.query)));
});
