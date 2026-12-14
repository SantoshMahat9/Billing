import mongoose from 'mongoose';
import { Purchase } from '../models/Purchase.js';
import { Supplier } from '../models/Supplier.js';
import { SUPPLIER_CORRECTIONS, SUPPLIER_PAY_METHODS, SupplierPayment } from '../models/SupplierPayment.js';
import { AppError, isDuplicateKey, notFound } from '../utils/errors.js';
import { nextSequence } from './counters.js';

type SupplierDoc = InstanceType<typeof Supplier>;
export type SupplierPayMethod = (typeof SUPPLIER_PAY_METHODS)[number];
export type SupplierCorrection = (typeof SUPPLIER_CORRECTIONS)[number];
export const isCorrection = (method: string): method is SupplierCorrection =>
  (SUPPLIER_CORRECTIONS as readonly string[]).includes(method);

export function toPublicSupplier(s: SupplierDoc) {
  return {
    id: String(s._id),
    name: s.name,
    phone: s.phone,
    address: s.address,
    notes: s.notes,
    openingBalancePaise: s.openingBalancePaise,
    balancePaise: s.balancePaise,
    active: s.active,
  };
}

export async function findSupplier(id: string) {
  const supplier = await Supplier.findById(id);
  if (!supplier) throw notFound('Supplier');
  return supplier;
}

/** What the shop owes all suppliers together, deactivated ones included. */
export async function supplierDues() {
  const [row] = await Supplier.aggregate<{ total: number; count: number }>([
    { $match: { balancePaise: { $gt: 0 } } },
    { $group: { _id: null, total: { $sum: '$balancePaise' }, count: { $sum: 1 } } },
  ]);
  return { totalOwedPaise: row?.total ?? 0, suppliersOwed: row?.count ?? 0 };
}

/**
 * What was owed before this system. Can be entered once, when the supplier is added
 * or later (suppliers are often added in a hurry from the purchase screen).
 */
export async function setOpeningBalance(id: string, amountPaise: number) {
  const result = await Supplier.updateOne(
    { _id: id, openingBalancePaise: { $in: [0, null] } },
    { $set: { openingBalancePaise: amountPaise }, $inc: { balancePaise: amountPaise } },
  );
  const supplier = await findSupplier(id);
  if (result.modifiedCount !== 1) {
    throw new AppError(409, 'OPENING_ALREADY_SET', 'The old balance of this supplier has already been entered');
  }
  return supplier;
}

export interface SupplierLedgerEntry {
  type: 'opening' | 'purchase' | 'payment' | 'correction';
  date: Date;
  /** Purchase or payment number. */
  reference: string | null;
  id: string | null;
  method: string | null;
  note: string | null;
  purchaseTotalPaise: number | null;
  /** Added to what the shop owes. */
  addedPaise: number;
  /** Taken off what the shop owes. */
  reducedPaise: number;
  balancePaise: number;
}

/**
 * The supplier's account, rebuilt from the old balance, every purchase and every
 * payment, with a running balance, so it always explains what is owed.
 */
export async function supplierLedger(supplier: SupplierDoc) {
  const [purchases, payments] = await Promise.all([
    Purchase.find({ supplierId: supplier._id }),
    SupplierPayment.find({ supplierId: supplier._id }),
  ]);

  const rows: Omit<SupplierLedgerEntry, 'balancePaise'>[] = [
    ...purchases.map((p) => ({
      type: 'purchase' as const,
      date: p.createdAt,
      reference: p.purchaseNumber,
      id: String(p._id),
      method: p.paymentMethod ?? null,
      note: p.supplierInvoiceNumber || null,
      purchaseTotalPaise: p.totalPaise,
      addedPaise: p.duePaise,
      reducedPaise: 0,
    })),
    ...payments.map((p) => ({
      type: isCorrection(p.method) ? ('correction' as const) : ('payment' as const),
      date: p.createdAt,
      reference: p.paymentNumber,
      id: String(p._id),
      method: p.method,
      note: [p.reference, p.note].filter(Boolean).join(' · ') || null,
      purchaseTotalPaise: null,
      addedPaise: p.method === 'increase' ? p.amountPaise : 0,
      reducedPaise: p.method === 'increase' ? 0 : p.amountPaise,
    })),
  ].sort((a, b) => a.date.getTime() - b.date.getTime());

  if (supplier.openingBalancePaise > 0) {
    // It was owed before anything else here, whenever it was typed in.
    rows.unshift({
      type: 'opening',
      date: supplier.createdAt,
      reference: null,
      id: null,
      method: null,
      note: null,
      purchaseTotalPaise: null,
      addedPaise: supplier.openingBalancePaise,
      reducedPaise: 0,
    });
  }

  let balance = 0;
  const entries = rows.map((row) => {
    balance += row.addedPaise - row.reducedPaise;
    return { ...row, balancePaise: balance };
  });
  return {
    entries: entries.reverse(), // newest first
    balancePaise: supplier.balancePaise,
    // Equal to balancePaise unless something has gone wrong; shown so a mismatch is noticed.
    calculatedBalancePaise: balance,
  };
}

class AlreadySaved extends Error {}

export interface SupplierPaymentInput {
  idempotencyKey: string;
  amountPaise: number;
  method: SupplierPayMethod | SupplierCorrection;
  reference?: string;
  note?: string;
}

/** Records money paid to a supplier, or a correction without money. What is owed never goes below zero. */
export async function paySupplier(
  supplierId: string,
  input: SupplierPaymentInput,
  actor: { id: string; displayName: string },
) {
  const saved = async () => {
    const payment = await SupplierPayment.findOne({ idempotencyKey: input.idempotencyKey });
    return payment && { payment, replayed: true };
  };
  const replay = await saved();
  if (replay) return replay;

  const paymentId = new mongoose.Types.ObjectId();
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await SupplierPayment.exists({ idempotencyKey: input.idempotencyKey }).session(session)) {
        throw new AlreadySaved();
      }
      const change = input.method === 'increase' ? input.amountPaise : -input.amountPaise;
      const result = await Supplier.updateOne(
        { _id: supplierId, ...(change < 0 && { balancePaise: { $gte: -change } }) },
        { $inc: { balancePaise: change } },
        { session },
      );
      if (result.modifiedCount !== 1) {
        const supplier = await Supplier.findById(supplierId).session(session);
        if (!supplier) throw notFound('Supplier');
        throw new AppError(
          400,
          'SUPPLIER_OVERPAYMENT',
          `Only ₹${(supplier.balancePaise / 100).toFixed(2)} is owed to ${supplier.name}`,
        );
      }
      const seq = await nextSequence('supplierPayment', session);
      await SupplierPayment.create(
        [
          {
            _id: paymentId,
            paymentNumber: `SPAY-${String(seq).padStart(6, '0')}`,
            idempotencyKey: input.idempotencyKey,
            supplierId,
            amountPaise: input.amountPaise,
            method: input.method,
            reference: input.reference || undefined,
            note: input.note || undefined,
            createdBy: actor.id,
            createdByName: actor.displayName,
          },
        ],
        { session },
      );
    });
  } catch (error) {
    if (error instanceof AlreadySaved || isDuplicateKey(error)) {
      const payment = await saved();
      if (payment) return payment;
    }
    throw error;
  }
  return { payment: (await SupplierPayment.findById(paymentId))!, replayed: false };
}

export function toPublicSupplierPayment(p: InstanceType<typeof SupplierPayment>) {
  return {
    id: String(p._id),
    paymentNumber: p.paymentNumber,
    supplierId: String(p.supplierId),
    amountPaise: p.amountPaise,
    method: p.method,
    reference: p.reference ?? null,
    note: p.note ?? null,
    createdByName: p.createdByName,
    createdAt: p.createdAt,
  };
}
