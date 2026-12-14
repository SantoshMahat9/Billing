import mongoose from 'mongoose';
import { Product } from '../models/Product.js';
import { Purchase } from '../models/Purchase.js';
import { ADJUSTMENT_TYPES, StockMovement } from '../models/StockMovement.js';
import { Supplier } from '../models/Supplier.js';
import { AppError, isDuplicateKey, notFound } from '../utils/errors.js';
import { lineTotalPaise, WHOLE_UNITS } from './billing.js';
import { nextSequence } from './counters.js';
import { toMilli } from './products.js';
import type { SupplierPayMethod } from './suppliers.js';

interface Actor {
  id: string;
  displayName: string;
}

class AlreadySaved extends Error {}

const formatQty = (milli: number) => String(milli / 1000);

function assertWholeQuantity(product: InstanceType<typeof Product>, quantityMilli: number) {
  if (WHOLE_UNITS.includes(product.unit) && quantityMilli % 1000 !== 0) {
    throw new AppError(400, 'WHOLE_QUANTITY', `${product.name} is counted in whole numbers`);
  }
}

// ---------------------------------------------------------------- purchases

export interface PurchaseInput {
  idempotencyKey: string;
  supplierId?: string;
  supplierInvoiceNumber: string;
  note: string;
  items: { productId: string; quantity: number; unitCostPaise: number }[];
  /** Paid now; the rest is owed to the supplier. */
  payment: { paidPaise: number; method?: SupplierPayMethod; reference?: string };
}

/**
 * Records goods bought and adds them to stock, in one transaction. The product's
 * purchase price becomes the latest cost; its selling price is never changed here.
 * Whatever is not paid now is added to what the shop owes the supplier.
 */
export async function createPurchase(input: PurchaseInput, actor: Actor) {
  const replay = await Purchase.findOne({ idempotencyKey: input.idempotencyKey });
  if (replay) return { purchase: replay, replayed: true };

  const purchaseId = new mongoose.Types.ObjectId();
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await Purchase.exists({ idempotencyKey: input.idempotencyKey }).session(session)) {
        throw new AlreadySaved();
      }

      const supplier = input.supplierId ? await Supplier.findById(input.supplierId).session(session) : null;
      if (input.supplierId && !supplier) {
        throw new AppError(404, 'UNKNOWN_SUPPLIER', 'That supplier does not exist');
      }
      if (supplier && !supplier.active) {
        throw new AppError(409, 'SUPPLIER_INACTIVE', `${supplier.name} has been deactivated`);
      }

      const products = await Product.find({ _id: { $in: input.items.map((i) => i.productId) } }).session(session);
      const byId = new Map(products.map((p) => [String(p._id), p]));
      const lines = input.items.map((item) => {
        const product = byId.get(item.productId);
        if (!product) throw new AppError(404, 'UNKNOWN_PRODUCT', 'A product on this purchase no longer exists');
        const quantityMilli = toMilli(item.quantity);
        assertWholeQuantity(product, quantityMilli);
        return {
          product,
          quantityMilli,
          unitCostPaise: item.unitCostPaise,
          lineTotalPaise: lineTotalPaise(quantityMilli, item.unitCostPaise),
        };
      });

      const totalPaise = lines.reduce((sum, l) => sum + l.lineTotalPaise, 0);
      const { paidPaise } = input.payment;
      const duePaise = totalPaise - paidPaise;
      if (duePaise < 0) {
        throw new AppError(400, 'PURCHASE_OVERPAID', 'The amount paid is more than the purchase total');
      }
      if (duePaise > 0) {
        if (!supplier) {
          throw new AppError(400, 'SUPPLIER_REQUIRED', 'Choose the supplier this purchase is still owed to');
        }
        await Supplier.updateOne({ _id: supplier._id }, { $inc: { balancePaise: duePaise } }, { session });
      }

      const seq = await nextSequence('purchase', session);
      const purchaseNumber = `PUR-${String(seq).padStart(6, '0')}`;

      for (const line of lines) {
        await Product.updateOne(
          { _id: line.product._id },
          { $inc: { stockMilli: line.quantityMilli }, $set: { purchasePricePaise: line.unitCostPaise } },
          { session },
        );
      }

      await Purchase.create(
        [
          {
            _id: purchaseId,
            purchaseNumber,
            idempotencyKey: input.idempotencyKey,
            supplierId: supplier?._id ?? null,
            supplierName: supplier?.name ?? null,
            supplierInvoiceNumber: input.supplierInvoiceNumber,
            note: input.note,
            items: lines.map((l) => ({
              productId: l.product._id,
              productCode: l.product.productCode,
              name: l.product.name,
              unit: l.product.unit,
              quantityMilli: l.quantityMilli,
              unitCostPaise: l.unitCostPaise,
              lineTotalPaise: l.lineTotalPaise,
            })),
            totalPaise,
            paidPaise,
            paymentMethod: paidPaise > 0 ? input.payment.method : null,
            paymentReference: paidPaise > 0 ? (input.payment.reference ?? '') : '',
            duePaise,
            createdBy: actor.id,
            createdByName: actor.displayName,
          },
        ],
        { session },
      );

      await StockMovement.insertMany(
        lines.map((l) => ({
          productId: l.product._id,
          movementType: 'purchase',
          quantityDeltaMilli: l.quantityMilli,
          referenceType: 'purchase',
          referenceId: purchaseId,
          referenceNumber: purchaseNumber,
          createdBy: actor.id,
          createdByName: actor.displayName,
        })),
        { session },
      );
    });
  } catch (error) {
    if (error instanceof AlreadySaved || isDuplicateKey(error)) {
      const purchase = await Purchase.findOne({ idempotencyKey: input.idempotencyKey });
      if (purchase) return { purchase, replayed: true };
    }
    throw error;
  }
  return { purchase: (await Purchase.findById(purchaseId))!, replayed: false };
}

export function toPublicPurchase(p: InstanceType<typeof Purchase>) {
  return {
    id: String(p._id),
    purchaseNumber: p.purchaseNumber,
    supplierId: p.supplierId ? String(p.supplierId) : null,
    supplierName: p.supplierName ?? null,
    supplierInvoiceNumber: p.supplierInvoiceNumber,
    note: p.note,
    items: p.items.map((i) => ({
      productId: String(i.productId),
      productCode: i.productCode,
      name: i.name,
      unit: i.unit,
      quantity: i.quantityMilli / 1000,
      unitCostPaise: i.unitCostPaise,
      lineTotalPaise: i.lineTotalPaise,
    })),
    totalPaise: p.totalPaise,
    paidPaise: p.paidPaise ?? null,
    paymentMethod: p.paymentMethod ?? null,
    paymentReference: p.paymentReference,
    duePaise: p.duePaise,
    createdByName: p.createdByName,
    createdAt: p.createdAt,
  };
}

// ---------------------------------------------------------------- adjustments

export type AdjustmentType = (typeof ADJUSTMENT_TYPES)[number];

export interface AdjustmentInput {
  idempotencyKey: string;
  productId: string;
  reason: AdjustmentType;
  /** For every reason except stock_count. Damage, expiry and internal use always remove. */
  change?: 'add' | 'remove';
  quantity?: number;
  /** For stock_count: what was counted on the shelf. */
  countedQuantity?: number;
  note: string;
}

/** Changes stock for a reason other than a sale, purchase or return. Stock never goes below zero. */
export async function createAdjustment(input: AdjustmentInput, actor: Actor) {
  const replay = await StockMovement.findOne({ idempotencyKey: input.idempotencyKey });
  if (replay) return { movement: replay, replayed: true };

  const movementId = new mongoose.Types.ObjectId();
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await StockMovement.exists({ idempotencyKey: input.idempotencyKey }).session(session)) {
        throw new AlreadySaved();
      }
      const product = await Product.findById(input.productId).session(session);
      if (!product) throw notFound('Product');

      let deltaMilli: number;
      if (input.reason === 'stock_count') {
        const countedMilli = toMilli(input.countedQuantity!);
        assertWholeQuantity(product, countedMilli);
        deltaMilli = countedMilli - product.stockMilli;
        // Set only if nothing was sold since the stock was read.
        const result = await Product.updateOne(
          { _id: product._id, stockMilli: product.stockMilli },
          { $set: { stockMilli: countedMilli } },
          { session },
        );
        if (result.matchedCount !== 1) {
          throw new AppError(409, 'STOCK_CHANGED', 'The stock changed while saving. Please try again');
        }
      } else {
        const quantityMilli = toMilli(input.quantity!);
        assertWholeQuantity(product, quantityMilli);
        deltaMilli = input.change === 'add' ? quantityMilli : -quantityMilli;
        const result = await Product.updateOne(
          { _id: product._id, ...(deltaMilli < 0 && { stockMilli: { $gte: -deltaMilli } }) },
          { $inc: { stockMilli: deltaMilli } },
          { session },
        );
        if (result.modifiedCount !== 1) {
          throw new AppError(
            409,
            'INSUFFICIENT_STOCK',
            `Only ${formatQty(product.stockMilli)} ${product.unit} of ${product.name} in stock`,
          );
        }
      }

      await StockMovement.create(
        [
          {
            _id: movementId,
            productId: product._id,
            movementType: input.reason,
            quantityDeltaMilli: deltaMilli,
            referenceType: 'adjustment',
            note: input.note || undefined,
            idempotencyKey: input.idempotencyKey,
            createdBy: actor.id,
            createdByName: actor.displayName,
          },
        ],
        { session },
      );
    });
  } catch (error) {
    if (error instanceof AlreadySaved || isDuplicateKey(error)) {
      const movement = await StockMovement.findOne({ idempotencyKey: input.idempotencyKey });
      if (movement) return { movement, replayed: true };
    }
    throw error;
  }
  return { movement: (await StockMovement.findById(movementId))!, replayed: false };
}

// ---------------------------------------------------------------- history

const PAGE_SIZE = 50;

export async function listMovements(query: {
  productId?: string;
  type?: string;
  from?: string;
  to?: string;
  page: number;
}) {
  const filter: Record<string, unknown> = {};
  if (query.productId) filter.productId = new mongoose.Types.ObjectId(query.productId);
  if (query.type) filter.movementType = query.type;
  if (query.from || query.to) {
    filter.createdAt = {
      ...(query.from && { $gte: new Date(query.from) }),
      ...(query.to && { $lt: new Date(query.to) }),
    };
  }
  const skip = (query.page - 1) * PAGE_SIZE;
  const sort = { createdAt: -1, _id: -1 } as const;
  const [rows, total] = await Promise.all([
    StockMovement.find(filter).sort(sort).skip(skip).limit(PAGE_SIZE),
    StockMovement.countDocuments(filter),
  ]);

  const products = await Product.find({ _id: { $in: [...new Set(rows.map((r) => String(r.productId)))] } });
  const productsById = new Map(products.map((p) => [String(p._id), p]));

  const movements = rows.map((m) => {
    const product = productsById.get(String(m.productId));
    return {
      id: String(m._id),
      productId: String(m.productId),
      productName: product?.name ?? '',
      productCode: product?.productCode ?? '',
      unit: product?.unit ?? '',
      type: m.movementType,
      quantity: m.quantityDeltaMilli / 1000,
      referenceType: m.referenceType ?? null,
      referenceId: m.referenceId ? String(m.referenceId) : null,
      referenceNumber: m.referenceNumber ?? null,
      note: m.note ?? null,
      createdByName: m.createdByName ?? null,
      createdAt: m.createdAt,
      balanceAfter: null as number | null,
    };
  });

  // For one product's full history, show the stock after each row, worked back
  // from today's stock, and check that the rows add up to it.
  let stockCheck = null;
  const product = query.productId ? await Product.findById(query.productId) : null;
  if (product && !query.type && !query.from && !query.to) {
    const sums = await StockMovement.aggregate<{ _id: null; total: number }>([
      { $match: { productId: product._id } },
      { $group: { _id: null, total: { $sum: '$quantityDeltaMilli' } } },
    ]);
    const newer = skip
      ? await StockMovement.aggregate<{ _id: null; total: number }>([
          { $match: { productId: product._id } },
          { $sort: sort },
          { $limit: skip },
          { $group: { _id: null, total: { $sum: '$quantityDeltaMilli' } } },
        ])
      : [];
    let balance = product.stockMilli - (newer[0]?.total ?? 0);
    for (const m of movements) {
      m.balanceAfter = balance / 1000;
      balance -= Math.round(m.quantity * 1000);
    }
    stockCheck = { stock: product.stockMilli / 1000, fromMovements: (sums[0]?.total ?? 0) / 1000 };
  }

  return { movements, total, page: query.page, pageSize: PAGE_SIZE, stockCheck };
}
