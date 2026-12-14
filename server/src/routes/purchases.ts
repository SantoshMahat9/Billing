import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { Purchase } from '../models/Purchase.js';
import { SUPPLIER_PAY_METHODS } from '../models/SupplierPayment.js';
import { recordAudit } from '../services/audit.js';
import { createPurchase, toPublicPurchase } from '../services/inventory.js';
import { notFound } from '../utils/errors.js';
import {
  dateRangeSchema,
  escapeRegex,
  idempotencyKeySchema,
  objectIdSchema,
  quantitySchema,
} from '../utils/schemas.js';

const PAGE_SIZE = 50;

const purchaseSchema = z.strictObject({
  idempotencyKey: idempotencyKeySchema,
  supplierId: objectIdSchema.optional(),
  supplierInvoiceNumber: z.string().trim().max(40).default(''),
  note: z.string().trim().max(300).default(''),
  items: z
    .array(
      z.strictObject({
        productId: objectIdSchema,
        quantity: quantitySchema,
        unitCostPaise: z.number().int().min(0).max(100_000_000),
      }),
    )
    .min(1, 'Add at least one product')
    .max(200),
  // Always stated, so nothing is taken as paid, or as owed, by accident.
  payment: z
    .strictObject({
      paidPaise: z.number().int().min(0).max(1_000_000_000_000),
      method: z.enum(SUPPLIER_PAY_METHODS).optional(),
      reference: z.string().trim().max(50).optional(),
    })
    .refine((p) => p.paidPaise === 0 || p.method, 'Choose how it was paid'),
});

const listSchema = z.object({
  search: z.string().trim().max(60).default(''),
  supplierId: objectIdSchema.optional(),
  ...dateRangeSchema,
  page: z.coerce.number().int().min(1).default(1),
});

export const purchaseRoutes = Router();
purchaseRoutes.use(requirePermission('purchases:create'));

purchaseRoutes.get('/', async (req, res) => {
  const { search, supplierId, from, to, page } = listSchema.parse(req.query);
  const filter: Record<string, unknown> = {};
  if (supplierId) filter.supplierId = supplierId;
  if (from || to) filter.createdAt = { ...(from && { $gte: new Date(from) }), ...(to && { $lt: new Date(to) }) };
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ purchaseNumber: pattern }, { supplierName: pattern }, { supplierInvoiceNumber: pattern }];
  }
  const [purchases, total] = await Promise.all([
    Purchase.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE),
    Purchase.countDocuments(filter),
  ]);
  res.json({ purchases: purchases.map(toPublicPurchase), total, page, pageSize: PAGE_SIZE });
});

purchaseRoutes.get('/:id', async (req, res) => {
  const purchase = await Purchase.findById(objectIdSchema.parse(req.params.id));
  if (!purchase) throw notFound('Purchase');
  res.json({ purchase: toPublicPurchase(purchase) });
});

purchaseRoutes.post('/', async (req, res) => {
  const input = purchaseSchema.parse(req.body);
  const { purchase, replayed } = await createPurchase(input, req.auth!);
  if (!replayed) {
    await recordAudit(req, {
      action: 'purchase.create',
      entityType: 'purchase',
      entityId: String(purchase._id),
      details: {
        purchaseNumber: purchase.purchaseNumber,
        supplierName: purchase.supplierName,
        totalPaise: purchase.totalPaise,
        paidPaise: purchase.paidPaise,
        paymentMethod: purchase.paymentMethod,
        duePaise: purchase.duePaise,
        items: purchase.items.length,
      },
    });
  }
  res.status(replayed ? 200 : 201).json({ purchase: toPublicPurchase(purchase), replayed });
});
