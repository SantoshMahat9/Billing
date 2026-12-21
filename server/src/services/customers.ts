import mongoose, { type ClientSession } from 'mongoose';
import { Customer } from '../models/Customer.js';
import { CustomerPayment } from '../models/CustomerPayment.js';
import { Sale } from '../models/Sale.js';
import { SaleReturn } from '../models/SaleReturn.js';
import { UdharEntry } from '../models/UdharEntry.js';
import { AppError, isDuplicateKey, notFound } from '../utils/errors.js';
import { nextSequence } from './counters.js';

type CustomerDoc = InstanceType<typeof Customer>;

export function toPublicCustomer(c: CustomerDoc) {
  return {
    id: String(c._id),
    name: c.name,
    phone: c.phone,
    whatsappNumber: c.whatsappNumber,
    whatsappOptIn: c.whatsappOptIn,
    whatsappOptInAt: c.whatsappOptInAt ?? null,
    address: c.address,
    openingBalancePaise: c.openingBalancePaise,
    balancePaise: c.balancePaise,
    creditLimitPaise: c.creditLimitPaise ?? null,
    payByDate: c.payByDate ?? null,
    active: c.active,
  };
}

export async function findCustomer(id: string) {
  const customer = await Customer.findById(id);
  if (!customer) throw notFound('Customer');
  return customer;
}

export interface LedgerEntry {
  type: 'opening' | 'sale' | 'payment' | 'return' | 'udhar';
  date: Date;
  /** Bill or receipt number. */
  reference: string | null;
  id: string | null;
  method: string | null;
  billTotalPaise: number | null;
  /** What Udhar without a bill was for. */
  note: string | null;
  /** Added to what the customer owes. */
  debitPaise: number;
  /** Taken off what the customer owes. */
  creditPaise: number;
  balancePaise: number;
}

/**
 * The customer's account: opening balance, every bill, payment, return and
 * Udhar without a bill, with a running balance. It is rebuilt from the records, so it always explains the balance.
 */
export async function customerLedger(customer: CustomerDoc) {
  const [sales, payments, returns, udhar] = await Promise.all([
    Sale.find({ customerId: customer._id }).sort({ createdAt: 1, _id: 1 }),
    CustomerPayment.find({ customerId: customer._id }).sort({ createdAt: 1, _id: 1 }),
    SaleReturn.find({ customerId: customer._id }).sort({ createdAt: 1, _id: 1 }),
    UdharEntry.find({ customerId: customer._id }).sort({ createdAt: 1, _id: 1 }),
  ]);

  const rows: Omit<LedgerEntry, 'balancePaise'>[] = [];
  if (customer.openingBalancePaise > 0) {
    rows.push({
      type: 'opening',
      date: customer.createdAt,
      reference: null,
      id: null,
      method: null,
      billTotalPaise: null,
      note: null,
      debitPaise: customer.openingBalancePaise,
      creditPaise: 0,
    });
  }
  for (const s of sales) {
    rows.push({
      type: 'sale',
      date: s.createdAt,
      reference: s.billNumber,
      id: String(s._id),
      method: s.paymentMethod,
      billTotalPaise: s.grandTotalPaise,
      note: null,
      debitPaise: s.dueAmountPaise,
      creditPaise: 0,
    });
  }
  for (const p of payments) {
    rows.push({
      type: 'payment',
      date: p.createdAt,
      reference: p.receiptNumber,
      id: String(p._id),
      method: p.method,
      billTotalPaise: null,
      note: null,
      debitPaise: 0,
      creditPaise: p.amountPaise,
    });
  }
  // Every return is listed; only one refunded against Udhar changes the balance.
  for (const r of returns) {
    rows.push({
      type: 'return',
      date: r.createdAt,
      reference: r.returnNumber,
      id: String(r.saleId),
      method: r.refundMethod,
      billTotalPaise: r.refundPaise,
      note: null,
      debitPaise: 0,
      creditPaise: r.refundMethod === 'udhar' ? r.refundPaise : 0,
    });
  }
  for (const u of udhar) {
    rows.push({
      type: 'udhar',
      date: u.createdAt,
      reference: u.entryNumber,
      id: String(u._id),
      method: u.method,
      billTotalPaise: null,
      note: u.note,
      debitPaise: u.amountPaise,
      creditPaise: 0,
    });
  }
  rows.sort((a, b) => a.date.getTime() - b.date.getTime());

  let balance = 0;
  const entries: LedgerEntry[] = rows.map((row) => {
    balance += row.debitPaise - row.creditPaise;
    return { ...row, balancePaise: balance };
  });

  return {
    entries: entries.reverse(), // newest first
    balancePaise: customer.balancePaise,
    // Equal to balancePaise unless something has gone wrong; shown so a mismatch is noticed.
    calculatedBalancePaise: balance,
  };
}

class AlreadySaved extends Error {}

/** A promised date is about money still due; once nothing is due, it is taken off. */
export async function clearPayByIfPaid(customerId: unknown, session: ClientSession) {
  await Customer.updateOne(
    { _id: customerId, balancePaise: { $lte: 0 }, payByDate: { $ne: null } },
    { $set: { payByDate: null } },
    { session },
  );
}

/** Refuses Udhar that would take the customer over their limit. */
export function checkCreditLimit(customer: CustomerDoc, extraPaise: number) {
  if (customer.creditLimitPaise == null) return;
  const room = customer.creditLimitPaise - customer.balancePaise;
  if (extraPaise > room) {
    throw new AppError(
      409,
      'CREDIT_LIMIT',
      `${customer.name} can take only ₹${(Math.max(0, room) / 100).toFixed(2)} more on Udhar`,
    );
  }
}

export interface PaymentInput {
  amountPaise: number;
  method: 'cash' | 'upi';
  reference?: string;
  note?: string;
  idempotencyKey: string;
}

/** Records Udhar paid back. Refuses to take more than is due. */
export async function recordPayment(
  customerId: string,
  input: PaymentInput,
  actor: { id: string; displayName: string },
) {
  const replay = await CustomerPayment.findOne({ idempotencyKey: input.idempotencyKey });
  if (replay) return { payment: replay, replayed: true };

  const paymentId = new mongoose.Types.ObjectId();
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await CustomerPayment.exists({ idempotencyKey: input.idempotencyKey }).session(session)) {
        throw new AlreadySaved();
      }
      const result = await Customer.updateOne(
        { _id: customerId, balancePaise: { $gte: input.amountPaise } },
        { $inc: { balancePaise: -input.amountPaise } },
        { session },
      );
      if (result.modifiedCount !== 1) {
        const customer = await Customer.findById(customerId).session(session);
        if (!customer) throw notFound('Customer');
        throw new AppError(
          400,
          'OVERPAYMENT',
          `Only ₹${(customer.balancePaise / 100).toFixed(2)} is due from ${customer.name}`,
        );
      }
      await clearPayByIfPaid(customerId, session);
      const seq = await nextSequence('payment', session);
      await CustomerPayment.create(
        [
          {
            _id: paymentId,
            receiptNumber: `RCPT-${String(seq).padStart(6, '0')}`,
            idempotencyKey: input.idempotencyKey,
            customerId,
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
      const payment = await CustomerPayment.findOne({ idempotencyKey: input.idempotencyKey });
      if (payment) return { payment, replayed: true };
    }
    throw error;
  }
  return { payment: (await CustomerPayment.findById(paymentId))!, replayed: false };
}

export interface UdharInput {
  amountPaise: number;
  method: 'cash' | 'upi' | 'other';
  note: string;
  idempotencyKey: string;
}

/** Records Udhar given without a bill, such as cash lent. Keeps to the customer's Udhar limit. */
export async function giveUdhar(customerId: string, input: UdharInput, actor: { id: string; displayName: string }) {
  const replay = await UdharEntry.findOne({ idempotencyKey: input.idempotencyKey });
  if (replay) return { entry: replay, replayed: true };

  const entryId = new mongoose.Types.ObjectId();
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await UdharEntry.exists({ idempotencyKey: input.idempotencyKey }).session(session)) {
        throw new AlreadySaved();
      }
      // Read in this transaction: a clash with a bill for the same customer is retried.
      const customer = await Customer.findById(customerId).session(session);
      if (!customer) throw notFound('Customer');
      if (!customer.active) throw new AppError(409, 'CUSTOMER_INACTIVE', 'This customer has been deactivated');
      checkCreditLimit(customer, input.amountPaise);
      await Customer.updateOne({ _id: customerId }, { $inc: { balancePaise: input.amountPaise } }, { session });
      const seq = await nextSequence('udhar', session);
      await UdharEntry.create(
        [
          {
            _id: entryId,
            entryNumber: `UDH-${String(seq).padStart(6, '0')}`,
            idempotencyKey: input.idempotencyKey,
            customerId,
            amountPaise: input.amountPaise,
            method: input.method,
            note: input.note,
            createdBy: actor.id,
            createdByName: actor.displayName,
          },
        ],
        { session },
      );
    });
  } catch (error) {
    if (error instanceof AlreadySaved || isDuplicateKey(error)) {
      const entry = await UdharEntry.findOne({ idempotencyKey: input.idempotencyKey });
      if (entry) return { entry, replayed: true };
    }
    throw error;
  }
  return { entry: (await UdharEntry.findById(entryId))!, replayed: false };
}

/** Sets or removes the day a customer promised to pay. Only makes sense while money is due. */
export async function setPayByDate(customerId: string, payByDate: string | null) {
  const customer = await Customer.findOneAndUpdate(
    { _id: customerId, ...(payByDate !== null && { balancePaise: { $gt: 0 } }) },
    { $set: { payByDate } },
    { returnDocument: 'after' },
  );
  if (customer) return customer;
  await findCustomer(customerId);
  throw new AppError(409, 'NOTHING_DUE', 'This customer has no Udhar to pay');
}

export function toPublicUdharEntry(u: InstanceType<typeof UdharEntry>) {
  return {
    id: String(u._id),
    entryNumber: u.entryNumber,
    customerId: String(u.customerId),
    amountPaise: u.amountPaise,
    method: u.method,
    note: u.note,
    createdByName: u.createdByName,
    createdAt: u.createdAt,
  };
}

export function toPublicPayment(p: InstanceType<typeof CustomerPayment>) {
  return {
    id: String(p._id),
    receiptNumber: p.receiptNumber,
    customerId: String(p.customerId),
    amountPaise: p.amountPaise,
    method: p.method,
    reference: p.reference ?? null,
    note: p.note ?? null,
    createdByName: p.createdByName,
    createdAt: p.createdAt,
  };
}
