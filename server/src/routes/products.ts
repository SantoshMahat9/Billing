import { Router, type Request } from 'express';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { Product, UNITS } from '../models/Product.js';
import { recordAudit } from '../services/audit.js';
import {
  asBarcodeError,
  assertCategoryExists,
  createProduct,
  PRODUCT_CODE_PATTERN,
  toMilli,
  toPublicProduct,
} from '../services/products.js';
import { AppError, forbidden, notFound } from '../utils/errors.js';
import { objectIdSchema } from '../utils/schemas.js';

const PAGE_SIZE = 50;

const paise = z.number().int('Use whole paise').min(0).max(1_000_000_000);

const quantity = z
  .number()
  .min(0)
  .max(10_000_000)
  .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'Use at most 3 decimal places');

const barcode = z
  .string()
  .trim()
  .regex(/^[!-~]{3,64}$/, 'Use 3-64 characters without spaces')
  .refine((code) => !PRODUCT_CODE_PATTERN.test(code), 'Codes like P0001 are reserved');

const barcodeList = z
  .array(barcode)
  .max(20)
  .transform((list) => [...new Set(list)]);

const fields = {
  name: z.string().trim().min(1).max(120),
  categoryId: objectIdSchema.nullable(),
  unit: z.enum(UNITS),
  purchasePricePaise: paise,
  sellingPricePaise: paise,
  mrpPaise: paise.nullable(),
  reorderLevel: quantity,
  barcodes: barcodeList,
};

const createSchema = z.strictObject({
  ...fields,
  categoryId: fields.categoryId.default(null),
  mrpPaise: fields.mrpPaise.default(null),
  reorderLevel: fields.reorderLevel.default(0),
  barcodes: barcodeList.default([]),
  openingStock: quantity.default(0),
});

// Stock is deliberately missing: it only changes through stock movements.
const updateSchema = z
  .strictObject({ ...fields, active: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to update');

const listSchema = z.object({
  search: z.string().trim().max(100).default(''),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  page: z.coerce.number().int().min(1).default(1),
  ids: z
    .string()
    .transform((s) => s.split(','))
    .pipe(z.array(objectIdSchema).max(200))
    .optional(),
});

const mapSchema = z.strictObject({ productId: objectIdSchema, barcode });

const PRICE_FIELDS = ['purchasePricePaise', 'sellingPricePaise', 'mrpPaise'] as const;

const present = (req: Request) => (product: InstanceType<typeof Product>) =>
  toPublicProduct(product, { includeCost: req.auth!.permissions.includes('products:manage') });

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function findProduct(id: string) {
  const product = await Product.findById(objectIdSchema.parse(id));
  if (!product) throw notFound('Product');
  return product;
}

export const productRoutes = Router();

productRoutes.get('/', requirePermission('products:view'), async (req, res) => {
  const { search, status, page, ids } = listSchema.parse(req.query);

  if (ids) {
    const products = await Product.find({ _id: { $in: ids } }).sort({ productCode: 1 });
    res.json({ products: products.map(present(req)), total: products.length });
    return;
  }

  const filter: Record<string, unknown> = {};
  if (status !== 'all') filter.active = status === 'active';
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: pattern }, { productCode: pattern }, { barcodes: search }];
  }
  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE),
    Product.countDocuments(filter),
  ]);
  res.json({ products: products.map(present(req)), total, page, pageSize: PAGE_SIZE });
});

// What a scanner reads: either one of our product codes or a manufacturer barcode.
productRoutes.get('/lookup', requirePermission('products:view'), async (req, res) => {
  const { code } = z.object({ code: z.string().trim().min(1).max(64) }).parse(req.query);
  const product = await Product.findOne(
    PRODUCT_CODE_PATTERN.test(code) ? { productCode: code.toUpperCase() } : { barcodes: code },
  );
  if (!product) throw new AppError(404, 'UNKNOWN_CODE', 'No product has this code');
  res.json({ product: present(req)(product) });
});

productRoutes.get('/:id', requirePermission('products:view'), async (req, res) => {
  res.json({ product: present(req)(await findProduct(String(req.params.id))) });
});

// A new product needs a price, so it requires permission to set prices too.
productRoutes.post(
  '/',
  requirePermission('products:manage'),
  requirePermission('prices:edit'),
  async (req, res) => {
    const input = createSchema.parse(req.body);
    const product = await createProduct(input, req.auth!.id, req.auth!.displayName);
    await recordAudit(req, {
      action: 'product.create',
      entityType: 'product',
      entityId: String(product._id),
      details: {
        productCode: product.productCode,
        name: product.name,
        sellingPricePaise: product.sellingPricePaise,
        openingStock: input.openingStock,
      },
    });
    res.status(201).json({ product: present(req)(product) });
  },
);

productRoutes.post('/barcode-map', requirePermission('products:manage'), async (req, res) => {
  const input = mapSchema.parse(req.body);
  const product = await findProduct(input.productId);
  if (!product.barcodes.includes(input.barcode)) {
    if (product.barcodes.length >= 20) {
      throw new AppError(400, 'TOO_MANY_BARCODES', 'This product already has 20 barcodes');
    }
    product.barcodes.push(input.barcode);
    try {
      await product.save();
    } catch (error) {
      throw asBarcodeError(error);
    }
    await recordAudit(req, {
      action: 'product.barcode_add',
      entityType: 'product',
      entityId: input.productId,
      details: { barcode: input.barcode },
    });
  }
  res.json({ product: present(req)(product) });
});

productRoutes.patch('/:id', requirePermission('products:manage'), async (req, res) => {
  const { reorderLevel, ...changes } = updateSchema.parse(req.body);
  const product = await findProduct(String(req.params.id));

  const priceChanges = Object.fromEntries(
    PRICE_FIELDS.filter(
      (key) => changes[key] !== undefined && changes[key] !== (product[key] ?? null),
    ).map((key) => [key, { from: product[key] ?? null, to: changes[key] }]),
  );
  if (Object.keys(priceChanges).length > 0 && !req.auth!.permissions.includes('prices:edit')) {
    throw forbidden();
  }
  await assertCategoryExists(changes.categoryId);

  product.set(changes);
  if (reorderLevel !== undefined) product.reorderLevelMilli = toMilli(reorderLevel);
  const changedFields = product.modifiedPaths();
  try {
    await product.save();
  } catch (error) {
    throw asBarcodeError(error);
  }

  if (changedFields.length > 0) {
    await recordAudit(req, {
      action: 'product.update',
      entityType: 'product',
      entityId: String(product._id),
      details: { productCode: product.productCode, changedFields, ...priceChanges },
    });
  }
  res.json({ product: present(req)(product) });
});
