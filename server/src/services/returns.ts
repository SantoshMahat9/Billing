import mongoose, { type ClientSession } from 'mongoose';
import { Customer } from '../models/Customer.js';
import { Product } from '../models/Product.js';
import { Sale } from '../models/Sale.js';
import { SaleReturn, REFUND_METHODS } from '../models/SaleReturn.js';
import { StockMovement } from '../models/StockMovement.js';
import { AppError, isDuplicateKey, notFound } from '../utils/errors.js';
import { discountAmountPaise, lineTotalPaise, roundToRupee, WHOLE_UNITS } from './billing.js';
import { nextSequence } from './counters.js';
import { clearPayByIfPaid } from './customers.js';
import { toMilli } from './products.js';

type SaleDoc = InstanceType<typeof Sale>;
export type RefundMethod = (typeof REFUND_METHODS)[number];

export interface ReturnLineInput {
  productId: string;
  quantity: number;
  restock: boolean;
}

export interface ReturnInput {
  idempotencyKey: string;
  saleId: string;
  items: ReturnLineInput[];
  reason: string;
  refundMethod: RefundMethod;
}

interface Actor {
  id: string;
  displayName: string;
}

/** How much of each product on the bill has already come back. */
async function returnedSoFar(saleId: mongoose.Types.ObjectId, session?: ClientSession) {
  const returned = new Map<string, number>();
  for (const r of await SaleReturn.find({ saleId }).session(session ?? null)) {
    for (const item of r.items) {
      const id = String(item.productId);
      returned.set(id, (returned.get(id) ?? 0) + item.quantityMilli);
    }
  }
  return returned;
}

/**
 * Works out the refund from the saved bill: the price on the bill less the
 * bill's discount. When the last items of a bill come back, the refunds add
 * up to exactly what was paid, with no paisa left over from rounding. A bill that
 * was rounded to whole rupees is also refunded in whole rupees.
 */
async function priceReturn(sale: SaleDoc, items: ReturnLineInput[], session?: ClientSession) {
  const returned = await returnedSoFar(sale._id, session);
  const lines = items.map((input) => {
    const item = sale.items.find((i) => String(i.productId) === input.productId);
    if (!item) throw new AppError(400, 'NOT_ON_BILL', 'That product is not on this bill');
    const quantityMilli = toMilli(input.quantity);
    if (WHOLE_UNITS.includes(item.unit) && quantityMilli % 1000 !== 0) {
      throw new AppError(400, 'WHOLE_QUANTITY', `${item.name} is counted in whole numbers`);
    }
    const leftMilli = item.quantityMilli - (returned.get(input.productId) ?? 0);
    if (quantityMilli > leftMilli) {
      throw new AppError(
        400,
        'RETURN_TOO_MUCH',
        `Only ${leftMilli / 1000} ${item.unit} of ${item.name} can still be returned`,
      );
    }
    const gross = lineTotalPaise(quantityMilli, item.unitPricePaise);
    return {
      item,
      quantityMilli,
      restock: input.restock,
      refundPaise: gross - discountAmountPaise(gross, sale.discountPercent),
    };
  });

  const stillPaid = sale.grandTotalPaise - (sale.refundedPaise ?? 0);
  const everythingBack = sale.items.every((item) => {
    const now = lines.find((l) => l.item.productId.equals(item.productId))?.quantityMilli ?? 0;
    return (returned.get(String(item.productId)) ?? 0) + now === item.quantityMilli;
  });
  const sum = lines.reduce((total, l) => total + l.refundPaise, 0);
  const wanted = sale.roundOffPaise == null ? sum : roundToRupee(sum);
  const refund = everythingBack ? stillPaid : Math.min(wanted, stillPaid);
  if (lines.length) {
    // The largest line takes the difference, so no line goes below zero.
    lines.reduce((a, b) => (b.refundPaise > a.refundPaise ? b : a)).refundPaise += refund - sum;
  }
  return { lines, refundPaise: lines.reduce((total, l) => total + l.refundPaise, 0) };
}

/** What can still be returned from a bill, for the return screen. */
export async function returnableItems(sale: SaleDoc) {
  const returned = await returnedSoFar(sale._id);
  return sale.items.map((item) => ({
    productId: String(item.productId),
    returnedQuantity: (returned.get(String(item.productId)) ?? 0) / 1000,
    returnableQuantity: (item.quantityMilli - (returned.get(String(item.productId)) ?? 0)) / 1000,
  }));
}

export async function quoteReturn(saleId: string, items: ReturnLineInput[]) {
  const sale = await Sale.findById(saleId);
  if (!sale) throw notFound('Bill');
  const { lines, refundPaise } = await priceReturn(sale, items);
  return {
    items: lines.map((l) => ({ productId: String(l.item.productId), refundPaise: l.refundPaise })),
    refundPaise,
  };
}

class AlreadySaved extends Error {}

/**
 * Records goods brought back: puts the ones marked for restocking back in
 * stock, and pays back or takes the amount off the customer's Udhar.
 */
export async function createReturn(input: ReturnInput, actor: Actor) {
  const replay = await SaleReturn.findOne({ idempotencyKey: input.idempotencyKey });
  if (replay) return { saleReturn: replay, replayed: true };

  const returnId = new mongoose.Types.ObjectId();
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await SaleReturn.exists({ idempotencyKey: input.idempotencyKey }).session(session)) {
        throw new AlreadySaved();
      }
      const sale = await Sale.findById(input.saleId).session(session);
      if (!sale) throw notFound('Bill');
      const { lines, refundPaise } = await priceReturn(sale, input.items, session);

      // Writing to the bill makes two returns of the same bill at once take turns,
      // so together they can never return more than was sold.
      await Sale.updateOne({ _id: sale._id }, { $inc: { refundedPaise: refundPaise } }, { session });

      if (input.refundMethod === 'udhar') {
        if (!sale.customerId) {
          throw new AppError(400, 'CUSTOMER_REQUIRED', 'This bill has no customer, so there is no Udhar to reduce');
        }
        const result = await Customer.updateOne(
          { _id: sale.customerId, balancePaise: { $gte: refundPaise } },
          { $inc: { balancePaise: -refundPaise } },
          { session },
        );
        if (result.modifiedCount !== 1) {
          const customer = await Customer.findById(sale.customerId).session(session);
          throw new AppError(
            400,
            'REFUND_MORE_THAN_DUE',
            `Only ₹${((customer?.balancePaise ?? 0) / 100).toFixed(2)} is due. Refund in cash or UPI instead`,
          );
        }
        await clearPayByIfPaid(sale.customerId, session);
      }

      const seq = await nextSequence('return', session);
      const returnNumber = `RET-${String(seq).padStart(6, '0')}`;

      const restocked = lines.filter((l) => l.restock);
      for (const line of restocked) {
        await Product.updateOne({ _id: line.item.productId }, { $inc: { stockMilli: line.quantityMilli } }, { session });
      }
      if (restocked.length) {
        await StockMovement.insertMany(
          restocked.map((l) => ({
            productId: l.item.productId,
            movementType: 'return',
            quantityDeltaMilli: l.quantityMilli,
            referenceType: 'return',
            referenceId: returnId,
            referenceNumber: returnNumber,
            note: input.reason,
            createdBy: actor.id,
            createdByName: actor.displayName,
          })),
          { session },
        );
      }

      await SaleReturn.create(
        [
          {
            _id: returnId,
            returnNumber,
            idempotencyKey: input.idempotencyKey,
            saleId: sale._id,
            billNumber: sale.billNumber,
            customerId: sale.customerId,
            customerName: sale.customerName,
            items: lines.map((l) => ({
              productId: l.item.productId,
              productCode: l.item.productCode,
              name: l.item.name,
              unit: l.item.unit,
              quantityMilli: l.quantityMilli,
              unitPricePaise: l.item.unitPricePaise,
              refundPaise: l.refundPaise,
              unitCostPaise: l.item.unitCostPaise ?? null,
              restock: l.restock,
            })),
            reason: input.reason,
            refundMethod: input.refundMethod,
            refundPaise,
            createdBy: actor.id,
            createdByName: actor.displayName,
          },
        ],
        { session },
      );
    });
  } catch (error) {
    if (error instanceof AlreadySaved || isDuplicateKey(error)) {
      const saleReturn = await SaleReturn.findOne({ idempotencyKey: input.idempotencyKey });
      if (saleReturn) return { saleReturn, replayed: true };
    }
    throw error;
  }
  return { saleReturn: (await SaleReturn.findById(returnId))!, replayed: false };
}

export function toPublicReturn(r: InstanceType<typeof SaleReturn>) {
  return {
    id: String(r._id),
    returnNumber: r.returnNumber,
    saleId: String(r.saleId),
    billNumber: r.billNumber,
    customerId: r.customerId ? String(r.customerId) : null,
    customerName: r.customerName ?? null,
    items: r.items.map((i) => ({
      productId: String(i.productId),
      productCode: i.productCode,
      name: i.name,
      unit: i.unit,
      quantity: i.quantityMilli / 1000,
      unitPricePaise: i.unitPricePaise,
      refundPaise: i.refundPaise,
      restock: i.restock,
    })),
    reason: r.reason,
    refundMethod: r.refundMethod,
    refundPaise: r.refundPaise,
    createdByName: r.createdByName,
    createdAt: r.createdAt,
  };
}
