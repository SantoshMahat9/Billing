import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { Customer } from '../models/Customer.js';
import { recordAudit } from '../services/audit.js';
import {
  customerLedger,
  findCustomer,
  recordPayment,
  toPublicCustomer,
  toPublicPayment,
} from '../services/customers.js';
import { forbidden } from '../utils/errors.js';
import { objectIdSchema } from '../utils/schemas.js';

const PAGE_SIZE = 50;

// Spaces and dashes are removed, so "98765 43210" and "98765-43210" match.
const phone = z
  .string()
  .transform((p) => p.replace(/[\s-]/g, ''))
  .pipe(z.union([z.literal(''), z.string().regex(/^\+?\d{7,15}$/, 'Enter a valid phone number')]));

const fields = {
  name: z.string().trim().min(1).max(100),
  phone,
  whatsappNumber: phone,
  whatsappOptIn: z.boolean(),
  address: z.string().trim().max(300),
};
// null removes the limit.
const creditLimitPaise = z.number().int().min(0).max(1_000_000_000).nullable();

const createSchema = z.strictObject({
  name: fields.name,
  phone: phone.default(''),
  whatsappNumber: phone.default(''),
  whatsappOptIn: z.boolean().default(false),
  address: fields.address.default(''),
  openingBalancePaise: z.number().int().min(0).max(1_000_000_000).default(0),
  creditLimitPaise: creditLimitPaise.default(null),
});

const updateSchema = z
  .strictObject({ ...fields, creditLimitPaise, active: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to update');

const listSchema = z.object({
  search: z.string().trim().max(100).default(''),
  due: z.enum(['0', '1']).default('0'),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  page: z.coerce.number().int().min(1).default(1),
});

const paymentSchema = z.strictObject({
  amountPaise: z.number().int().min(1).max(1_000_000_000),
  method: z.enum(['cash', 'upi']),
  reference: z.string().trim().max(50).optional(),
  note: z.string().trim().max(200).optional(),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/, 'Invalid key'),
});

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const customerRoutes = Router();

customerRoutes.get('/', requirePermission('customers:view'), async (req, res) => {
  const { search, due, status, page } = listSchema.parse(req.query);
  const filter: Record<string, unknown> = {};
  if (status !== 'all') filter.active = status === 'active';
  if (due === '1') filter.balancePaise = { $gt: 0 };
  if (search) {
    const digits = search.replace(/[\s-]/g, '');
    filter.$or = [
      { name: new RegExp(escapeRegex(search), 'i') },
      ...(/^\+?\d+$/.test(digits) ? [{ phone: new RegExp(escapeRegex(digits)) }] : []),
    ];
  }
  const [customers, total, dueTotals] = await Promise.all([
    Customer.find(filter)
      .sort(due === '1' ? { balancePaise: -1, _id: 1 } : { name: 1, _id: 1 })
      .collation({ locale: 'en' })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE),
    Customer.countDocuments(filter),
    Customer.aggregate<{ total: number; count: number }>([
      { $match: { balancePaise: { $gt: 0 } } },
      { $group: { _id: null, total: { $sum: '$balancePaise' }, count: { $sum: 1 } } },
    ]),
  ]);
  res.json({
    customers: customers.map(toPublicCustomer),
    total,
    page,
    pageSize: PAGE_SIZE,
    // Across all customers, for the summary at the top of the screen.
    totalDuePaise: dueTotals[0]?.total ?? 0,
    customersWithDue: dueTotals[0]?.count ?? 0,
  });
});

customerRoutes.post('/', requirePermission('customers:manage'), async (req, res) => {
  const input = createSchema.parse(req.body);
  // An old balance is money owed; only people who handle Udhar may set it, or a limit.
  if ((input.openingBalancePaise > 0 || input.creditLimitPaise !== null) && !req.auth!.permissions.includes('payments:collect')) {
    throw forbidden();
  }
  const customer = await Customer.create({
    ...input,
    balancePaise: input.openingBalancePaise,
    ...(input.whatsappOptIn && { whatsappOptInAt: new Date(), whatsappOptInBy: req.auth!.id }),
  });
  await recordAudit(req, {
    action: 'customer.create',
    entityType: 'customer',
    entityId: String(customer._id),
    details: {
      name: customer.name,
      openingBalancePaise: customer.openingBalancePaise,
      whatsappOptIn: customer.whatsappOptIn,
    },
  });
  res.status(201).json({ customer: toPublicCustomer(customer) });
});

customerRoutes.get('/:id', requirePermission('customers:view'), async (req, res) => {
  const customer = await findCustomer(objectIdSchema.parse(req.params.id));
  res.json({ customer: toPublicCustomer(customer) });
});

customerRoutes.patch('/:id', requirePermission('customers:manage'), async (req, res) => {
  const changes = updateSchema.parse(req.body);
  if (changes.creditLimitPaise !== undefined && !req.auth!.permissions.includes('payments:collect')) throw forbidden();
  const customer = await findCustomer(objectIdSchema.parse(req.params.id));
  customer.set(changes);
  // Record who confirmed WhatsApp consent, and when.
  if (customer.isModified('whatsappOptIn')) {
    customer.whatsappOptInAt = customer.whatsappOptIn ? new Date() : null;
    customer.whatsappOptInBy = customer.whatsappOptIn
      ? new mongoose.Types.ObjectId(req.auth!.id)
      : null;
  }
  const changedFields = customer.modifiedPaths();
  await customer.save();
  if (changedFields.length > 0) {
    await recordAudit(req, {
      action: 'customer.update',
      entityType: 'customer',
      entityId: String(customer._id),
      details: {
        changedFields,
        ...(changedFields.includes('creditLimitPaise') && { creditLimitPaise: customer.creditLimitPaise }),
        ...(changedFields.includes('whatsappOptIn') && { whatsappOptIn: customer.whatsappOptIn }),
      },
    });
  }
  res.json({ customer: toPublicCustomer(customer) });
});

customerRoutes.get('/:id/ledger', requirePermission('customers:view'), async (req, res) => {
  const customer = await findCustomer(objectIdSchema.parse(req.params.id));
  res.json({ customer: toPublicCustomer(customer), ...(await customerLedger(customer)) });
});

customerRoutes.post('/:id/payments', requirePermission('payments:collect'), async (req, res) => {
  const id = objectIdSchema.parse(req.params.id);
  const input = paymentSchema.parse(req.body);
  const { payment, replayed } = await recordPayment(id, input, req.auth!);
  if (!replayed) {
    await recordAudit(req, {
      action: 'customer.payment',
      entityType: 'customer',
      entityId: id,
      details: { receiptNumber: payment.receiptNumber, amountPaise: payment.amountPaise, method: payment.method },
    });
  }
  const customer = await findCustomer(id);
  res.status(replayed ? 200 : 201).json({
    payment: toPublicPayment(payment),
    replayed,
    customer: toPublicCustomer(customer),
  });
});
