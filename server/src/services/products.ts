import mongoose from 'mongoose';
import { Category } from '../models/Category.js';
import { Counter } from '../models/Counter.js';
import { Product, UNITS } from '../models/Product.js';
import { StockMovement } from '../models/StockMovement.js';
import { AppError, isDuplicateKey } from '../utils/errors.js';

export const toMilli = (quantity: number) => Math.round(quantity * 1000);

export const PRODUCT_CODE_PATTERN = /^P\d+$/i;

async function nextProductCode(): Promise<string> {
  const counter = await Counter.findByIdAndUpdate(
    'product',
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  );
  return `P${String(counter!.seq).padStart(4, '0')}`;
}

export async function assertCategoryExists(categoryId: string | null | undefined) {
  if (categoryId && !(await Category.exists({ _id: categoryId }))) {
    throw new AppError(400, 'UNKNOWN_CATEGORY', 'That category does not exist');
  }
}

/** Turns a duplicate-barcode database error into a message the user can act on. */
export function asBarcodeError(error: unknown): unknown {
  return isDuplicateKey(error)
    ? new AppError(409, 'BARCODE_TAKEN', 'That barcode already belongs to another product')
    : error;
}

export interface NewProduct {
  name: string;
  categoryId?: string | null;
  unit: (typeof UNITS)[number];
  purchasePricePaise: number;
  sellingPricePaise: number;
  mrpPaise?: number | null;
  openingStock: number;
  reorderLevel: number;
  barcodes: string[];
}

export async function createProduct(input: NewProduct, userId: string, createdByName?: string) {
  const { openingStock, reorderLevel, ...fields } = input;
  await assertCategoryExists(fields.categoryId);

  const productCode = await nextProductCode();
  const stockMilli = toMilli(openingStock);
  const _id = new mongoose.Types.ObjectId();

  // The product and its opening stock record are saved together or not at all.
  try {
    await mongoose.connection.transaction(async (session) => {
      await Product.create(
        [{ ...fields, _id, productCode, stockMilli, reorderLevelMilli: toMilli(reorderLevel) }],
        { session },
      );
      if (stockMilli > 0) {
        await StockMovement.create(
          [{ productId: _id, movementType: 'opening', quantityDeltaMilli: stockMilli, createdBy: userId, createdByName }],
          { session },
        );
      }
    });
  } catch (error) {
    throw asBarcodeError(error);
  }
  return (await Product.findById(_id))!;
}

export function toPublicProduct(
  product: InstanceType<typeof Product>,
  options: { includeCost: boolean },
) {
  return {
    id: String(product._id),
    productCode: product.productCode,
    name: product.name,
    categoryId: product.categoryId ? String(product.categoryId) : null,
    unit: product.unit,
    // Billing staff do not see what the shop paid.
    ...(options.includeCost && { purchasePricePaise: product.purchasePricePaise }),
    sellingPricePaise: product.sellingPricePaise,
    mrpPaise: product.mrpPaise ?? null,
    stock: product.stockMilli / 1000,
    reorderLevel: product.reorderLevelMilli / 1000,
    lowStock: product.reorderLevelMilli > 0 && product.stockMilli <= product.reorderLevelMilli,
    barcodes: [...product.barcodes],
    active: product.active,
  };
}
