import mongoose, { type ClientSession } from 'mongoose';
import { Customer } from '../models/Customer.js';
import { Product } from '../models/Product.js';
import { Sale } from '../models/Sale.js';
import { StockMovement } from '../models/StockMovement.js';
import { AppError, isDuplicateKey } from '../utils/errors.js';
import type { Permission } from '../utils/permissions.js';
import { computeBill, WHOLE_UNITS } from './billing.js';
import { nextSequence } from './counters.js';
import { toMilli } from './products.js';
import { getSettings } from './settings.js';

export interface CartInput {
  items: { productId: string; quantity: number }[];
  discountPercent: number;
}

export interface SaleInput extends CartInput {
  idempotencyKey: string;
  expectedGrandTotalPaise: number;
  /** Absent for a walk-in customer. */
  customerId?: string;
  payment:
    | { method: 'cash'; cashReceivedPaise?: number }
    | { method: 'upi'; reference?: string }
    | { method: 'credit' }
    // Any part not paid in cash or UPI becomes Udhar for the chosen customer.
    | { method: 'split'; cashPaise: number; upiPaise: number; upiReference?: string };
}

type Payment = SaleInput['payment'];

/** How a bill of `totalPaise` is paid: cash and UPI now, the rest as Udhar. */
export function paymentParts(payment: Payment, totalPaise: number) {
  switch (payment.method) {
    case 'cash':
      return { cashPaise: totalPaise, upiPaise: 0, duePaise: 0, reference: undefined };
    case 'upi':
      return { cashPaise: 0, upiPaise: totalPaise, duePaise: 0, reference: payment.reference || undefined };
    case 'credit':
      return { cashPaise: 0, upiPaise: 0, duePaise: totalPaise, reference: undefined };
    case 'split': {
      const duePaise = totalPaise - payment.cashPaise - payment.upiPaise;
      if (duePaise < 0) {
        throw new AppError(400, 'PAYMENT_MORE_THAN_TOTAL', 'Cash and UPI together are more than the bill');
      }
      return {
        cashPaise: payment.cashPaise,
        upiPaise: payment.upiPaise,
        duePaise,
        reference: (payment.upiPaise > 0 && payment.upiReference) || undefined,
      };
    }
  }
}

/** The bill's label: the one way it was paid, or 'mixed'. */
function methodLabel(parts: { cashPaise: number; upiPaise: number; duePaise: number }) {
  const used = (
    [
      ['cash', parts.cashPaise],
      ['upi', parts.upiPaise],
      ['credit', parts.duePaise],
    ] as const
  ).filter(([, amount]) => amount > 0);
  if (used.length > 1) return 'mixed';
  return used[0]?.[0] ?? 'cash';
}

interface Actor {
  id: string;
  username: string;
  displayName: string;
  permissions: Permission[];
}

async function checkDiscount(discountPercent: number, actor: Actor) {
  if (discountPercent === 0) return;
  if (!actor.permissions.includes('discount:apply')) {
    throw new AppError(403, 'DISCOUNT_NOT_ALLOWED', 'You are not allowed to give discounts');
  }
  const { maxDiscountPercent } = await getSettings();
  if (discountPercent > maxDiscountPercent) {
    throw new AppError(400, 'DISCOUNT_TOO_HIGH', `The maximum discount is ${maxDiscountPercent}%`);
  }
}

/** Prices the cart from the database. Prices sent by the browser are never used. */
async function priceCart(input: CartInput, roundBills: boolean, session?: ClientSession) {
  // Scanning the same product twice may arrive as two lines; combine them.
  const quantities = new Map<string, number>();
  for (const item of input.items) {
    quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + toMilli(item.quantity));
  }

  const ids = [...quantities.keys()];
  const products = await Product.find({ _id: { $in: ids } }).session(session ?? null);
  const byId = new Map(products.map((p) => [String(p._id), p]));

  const lines = ids.map((id) => {
    const product = byId.get(id);
    if (!product) throw new AppError(404, 'UNKNOWN_PRODUCT', 'A product on this bill no longer exists');
    if (!product.active) {
      throw new AppError(409, 'PRODUCT_INACTIVE', `${product.name} has been deactivated`);
    }
    const quantityMilli = quantities.get(id)!;
    if (WHOLE_UNITS.includes(product.unit) && quantityMilli % 1000 !== 0) {
      throw new AppError(400, 'WHOLE_QUANTITY', `${product.name} is sold in whole numbers`);
    }
    return { product, quantityMilli, unitPricePaise: product.sellingPricePaise };
  });

  const bill = computeBill(lines, input.discountPercent, roundBills);
  return { lines, bill };
}

export async function quoteSale(input: CartInput, actor: Actor) {
  await checkDiscount(input.discountPercent, actor);
  const { lines, bill } = await priceCart(input, (await getSettings()).roundBills);
  return {
    items: lines.map((l, i) => ({
      productId: String(l.product._id),
      quantity: l.quantityMilli / 1000,
      unitPricePaise: l.unitPricePaise,
      lineTotalPaise: bill.lineTotals[i],
      inStock: l.product.stockMilli / 1000,
      enoughStock: l.product.stockMilli >= l.quantityMilli,
    })),
    subtotalPaise: bill.subtotalPaise,
    discountPercent: input.discountPercent,
    discountAmountPaise: bill.discountAmountPaise,
    roundOffPaise: bill.roundOffPaise,
    grandTotalPaise: bill.grandTotalPaise,
  };
}

class AlreadySaved extends Error {}

/**
 * Saves the bill and takes the items out of stock, all in one transaction:
 * either everything is saved or nothing is.
 */
export async function createSale(input: SaleInput, actor: Actor) {
  const replay = await Sale.findOne({ idempotencyKey: input.idempotencyKey });
  if (replay) return { sale: replay, replayed: true };

  await checkDiscount(input.discountPercent, actor);
  if (input.payment.method === 'credit' && !input.customerId) {
    throw new AppError(400, 'CUSTOMER_REQUIRED', 'Choose a customer for a credit (Udhar) sale');
  }
  const { invoicePrefix: prefix, roundBills } = await getSettings();
  const saleId = new mongoose.Types.ObjectId();

  try {
    await mongoose.connection.transaction(async (session) => {
      // The transaction may be retried after a clash with another sale. If the
      // first attempt of a double-submit already won, stop here.
      if (await Sale.exists({ idempotencyKey: input.idempotencyKey }).session(session)) {
        throw new AlreadySaved();
      }

      const { lines, bill } = await priceCart(input, roundBills, session);
      if (bill.grandTotalPaise !== input.expectedGrandTotalPaise) {
        throw new AppError(409, 'PRICE_CHANGED', 'Prices changed since the bill was started');
      }

      let cashReceivedPaise: number | null = null;
      if (input.payment.method === 'cash' && input.payment.cashReceivedPaise !== undefined) {
        cashReceivedPaise = input.payment.cashReceivedPaise;
        if (cashReceivedPaise < bill.grandTotalPaise) {
          throw new AppError(400, 'CASH_TOO_LOW', 'Cash received is less than the payable amount');
        }
      }

      const customer = input.customerId
        ? await Customer.findById(input.customerId).session(session)
        : null;
      if (input.customerId && !customer) {
        throw new AppError(404, 'UNKNOWN_CUSTOMER', 'That customer does not exist');
      }
      if (customer && !customer.active) {
        throw new AppError(409, 'CUSTOMER_INACTIVE', `${customer.name} has been deactivated`);
      }
      const parts = paymentParts(input.payment, bill.grandTotalPaise);
      if (parts.duePaise > 0 && !customer) {
        throw new AppError(400, 'CUSTOMER_REQUIRED', 'Choose a customer for the Udhar part of this bill');
      }

      if (parts.duePaise > 0 && !actor.permissions.includes('udhar:give')) {
        throw new AppError(403, 'UDHAR_NOT_ALLOWED', 'You are not allowed to give Udhar');
      }
      // Read in this transaction: a clash with another bill for the same customer is retried.
      if (customer && parts.duePaise > 0 && customer.creditLimitPaise != null) {
        const room = customer.creditLimitPaise - customer.balancePaise;
        if (parts.duePaise > room) {
          throw new AppError(
            409,
            'CREDIT_LIMIT',
            `${customer.name} can take only ₹${(Math.max(0, room) / 100).toFixed(2)} more on Udhar`,
          );
        }
      }

      // Take stock only if enough is left. Two counters selling the last item
      // at once cannot both succeed.
      for (const line of lines) {
        const result = await Product.updateOne(
          { _id: line.product._id, stockMilli: { $gte: line.quantityMilli } },
          { $inc: { stockMilli: -line.quantityMilli } },
          { session },
        );
        if (result.modifiedCount !== 1) {
          throw new AppError(
            409,
            'INSUFFICIENT_STOCK',
            `Only ${line.product.stockMilli / 1000} ${line.product.unit} of ${line.product.name} in stock`,
          );
        }
      }

      if (customer && parts.duePaise > 0) {
        await Customer.updateOne(
          { _id: customer._id },
          { $inc: { balancePaise: parts.duePaise } },
          { session },
        );
      }

      const seq = await nextSequence('sale', session);
      const billNumber = `${prefix}-${String(seq).padStart(6, '0')}`;

      await Sale.create(
        [
          {
            _id: saleId,
            billNumber,
            idempotencyKey: input.idempotencyKey,
            customerId: customer?._id ?? null,
            customerName: customer?.name ?? null,
            items: lines.map((l, i) => ({
              productId: l.product._id,
              productCode: l.product.productCode,
              name: l.product.name,
              unit: l.product.unit,
              quantityMilli: l.quantityMilli,
              unitPricePaise: l.unitPricePaise,
              lineTotalPaise: bill.lineTotals[i],
              unitCostPaise: l.product.purchasePricePaise,
            })),
            subtotalPaise: bill.subtotalPaise,
            discountPercent: input.discountPercent,
            discountAmountPaise: bill.discountAmountPaise,
            roundOffPaise: roundBills ? bill.roundOffPaise : null,
            grandTotalPaise: bill.grandTotalPaise,
            paymentMethod: methodLabel(parts),
            paidAmountPaise: parts.cashPaise + parts.upiPaise,
            dueAmountPaise: parts.duePaise,
            payments: [
              ...(parts.cashPaise > 0 ? [{ method: 'cash', amountPaise: parts.cashPaise }] : []),
              ...(parts.upiPaise > 0 ? [{ method: 'upi', amountPaise: parts.upiPaise, reference: parts.reference }] : []),
            ],
            cashReceivedPaise,
            changePaise: cashReceivedPaise === null ? null : cashReceivedPaise - bill.grandTotalPaise,
            createdBy: actor.id,
            createdByName: actor.displayName,
          },
        ],
        { session },
      );

      await StockMovement.insertMany(
        lines.map((l) => ({
          productId: l.product._id,
          movementType: 'sale',
          quantityDeltaMilli: -l.quantityMilli,
          referenceType: 'sale',
          referenceId: saleId,
          referenceNumber: billNumber,
          createdBy: actor.id,
          createdByName: actor.displayName,
        })),
        { session },
      );
    });
  } catch (error) {
    if (error instanceof AlreadySaved || isDuplicateKey(error)) {
      const sale = await Sale.findOne({ idempotencyKey: input.idempotencyKey });
      if (sale) return { sale, replayed: true };
    }
    throw error;
  }

  return { sale: (await Sale.findById(saleId))!, replayed: false };
}

/** The customer's Udhar after a bill, for showing at the counter. */
export async function customerBalanceFor(sale: InstanceType<typeof Sale>): Promise<number | null> {
  if (!sale.customerId) return null;
  return (await Customer.findById(sale.customerId))?.balancePaise ?? null;
}

export function toPublicSale(sale: InstanceType<typeof Sale>) {
  return {
    id: String(sale._id),
    billNumber: sale.billNumber,
    customerId: sale.customerId ? String(sale.customerId) : null,
    customerName: sale.customerName ?? null,
    paymentMethod: sale.paymentMethod,
    items: sale.items.map((i) => ({
      productId: String(i.productId),
      productCode: i.productCode,
      name: i.name,
      unit: i.unit,
      quantity: i.quantityMilli / 1000,
      unitPricePaise: i.unitPricePaise,
      lineTotalPaise: i.lineTotalPaise,
    })),
    subtotalPaise: sale.subtotalPaise,
    discountPercent: sale.discountPercent,
    discountAmountPaise: sale.discountAmountPaise,
    roundOffPaise: sale.roundOffPaise ?? 0,
    grandTotalPaise: sale.grandTotalPaise,
    paidAmountPaise: sale.paidAmountPaise,
    dueAmountPaise: sale.dueAmountPaise,
    payments: sale.payments.map((p) => ({
      method: p.method,
      amountPaise: p.amountPaise,
      reference: p.reference ?? null,
    })),
    cashReceivedPaise: sale.cashReceivedPaise ?? null,
    changePaise: sale.changePaise ?? null,
    refundedPaise: sale.refundedPaise ?? 0,
    status: sale.status,
    createdByName: sale.createdByName,
    createdAt: sale.createdAt,
  };
}
