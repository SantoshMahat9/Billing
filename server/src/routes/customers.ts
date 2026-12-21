import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { requirePermission } from '../middleware/auth.js';
import { Customer } from '../models/Customer.js';
import { recordAudit } from '../services/audit.js';
import {
  customerLedger,
  findCustomer,
  giveUdhar,
  recordPayment,
  setPayByDate,
  toPublicCustomer,
  toPublicPayment,
  toPublicUdharEntry,
} from '../services/customers.js';
import { getSettings } from '../services/settings.js';
import { renderStatementPdf } from '../services/statement.js';
import { shopToday } from '../utils/dates.js';
import { AppError, forbidden } from '../utils/errors.js';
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
  // Customers who still owe money and promised to pay today, or before today.
  payBy: z.enum(['today', 'late']).optional(),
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

const udharSchema = z.strictObject({
  amountPaise: z.number().int().min(1).max(1_000_000_000),
  method: z.enum(['cash', 'upi', 'other']),
  note: z.string().trim().min(1).max(200),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/, 'Invalid key'),
});

// null takes the promised date off.
const payBySchema = z.strictObject({ payByDate: z.iso.date().nullable() });

const statementSchema = z
  .object({
    lang: z.enum(['en', 'hi']).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
  })
  .transform(({ lang, from, to }) => ({ lang, from: from ? new Date(from) : undefined, to: to ? new Date(to) : undefined }))
  .refine(({ from, to }) => !from || !to || to > from, 'The end date must be after the start date');

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function customerRoutes(env: Env): Router {
  const router = Router();

  router.get('/', requirePermission('customers:view'), async (req, res) => {
    const { search, due, payBy, status, page } = listSchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (status !== 'all') filter.active = status === 'active';
    if (due === '1' || payBy) filter.balancePaise = { $gt: 0 };
    const today = shopToday(env.SHOP_TIMEZONE);
    if (payBy) filter.payByDate = payBy === 'today' ? today : { $lt: today, $type: 'string' };
    if (search) {
      const digits = search.replace(/[\s-]/g, '');
      filter.$or = [
        { name: new RegExp(escapeRegex(search), 'i') },
        ...(/^\+?\d+$/.test(digits) ? [{ phone: new RegExp(escapeRegex(digits)) }] : []),
      ];
    }
    const [customers, total, dueTotals] = await Promise.all([
      Customer.find(filter)
        .sort(payBy ? { payByDate: 1, balancePaise: -1, _id: 1 } : due === '1' ? { balancePaise: -1, _id: 1 } : { name: 1, _id: 1 })
        .collation({ locale: 'en' })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE),
      Customer.countDocuments(filter),
      Customer.aggregate<{ _id: 'today' | 'late' | 'other'; total: number; count: number }>([
        { $match: { balancePaise: { $gt: 0 } } },
        {
          $group: {
            _id: {
              $switch: {
                branches: [
                  { case: { $eq: [{ $ifNull: ['$payByDate', null] }, null] }, then: 'other' },
                  { case: { $eq: ['$payByDate', today] }, then: 'today' },
                  { case: { $lt: ['$payByDate', today] }, then: 'late' },
                ],
                default: 'other',
              },
            },
            total: { $sum: '$balancePaise' },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);
    const promised = (when: 'today' | 'late') => {
      const group = dueTotals.find((g) => g._id === when);
      return { customers: group?.count ?? 0, duePaise: group?.total ?? 0 };
    };
    res.json({
      customers: customers.map(toPublicCustomer),
      total,
      page,
      pageSize: PAGE_SIZE,
      // Across all customers, for the summary at the top of the screen.
      totalDuePaise: dueTotals.reduce((sum, g) => sum + g.total, 0),
      customersWithDue: dueTotals.reduce((sum, g) => sum + g.count, 0),
      payToday: promised('today'),
      payLate: promised('late'),
    });
  });

  router.post('/', requirePermission('customers:manage'), async (req, res) => {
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

  router.get('/:id', requirePermission('customers:view'), async (req, res) => {
    const customer = await findCustomer(objectIdSchema.parse(req.params.id));
    res.json({ customer: toPublicCustomer(customer) });
  });

  router.patch('/:id', requirePermission('customers:manage'), async (req, res) => {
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

  router.get('/:id/ledger', requirePermission('customers:view'), async (req, res) => {
    const customer = await findCustomer(objectIdSchema.parse(req.params.id));
    res.json({ customer: toPublicCustomer(customer), ...(await customerLedger(customer)) });
  });

  // The customer's account as a PDF, to print or send. Without dates it is the whole account.
  router.get('/:id/statement.pdf', requirePermission('customers:view'), async (req, res) => {
    const { lang, from, to } = statementSchema.parse(req.query);
    const customer = await findCustomer(objectIdSchema.parse(req.params.id));
    const [{ entries }, settings] = await Promise.all([customerLedger(customer), getSettings()]);
    const pdf = await renderStatementPdf(customer, entries, settings, {
      language: lang ?? settings.defaultLanguage,
      timeZone: env.SHOP_TIMEZONE,
      from,
      to,
    });
    res
      .type('application/pdf')
      .set('Content-Disposition', 'inline; filename="statement.pdf"')
      .set('Cache-Control', 'no-store')
      .send(pdf);
  });

  // Udhar without a bill. Cash may leave the drawer, so only people who handle Udhar money.
  router.post('/:id/udhar', requirePermission('payments:collect'), async (req, res) => {
    const id = objectIdSchema.parse(req.params.id);
    const input = udharSchema.parse(req.body);
    const { entry, replayed } = await giveUdhar(id, input, req.auth!);
    if (!replayed) {
      await recordAudit(req, {
        action: 'customer.udhar',
        entityType: 'customer',
        entityId: id,
        details: { entryNumber: entry.entryNumber, amountPaise: entry.amountPaise, method: entry.method, note: entry.note },
      });
    }
    res.status(replayed ? 200 : 201).json({
      entry: toPublicUdharEntry(entry),
      replayed,
      customer: toPublicCustomer(await findCustomer(id)),
    });
  });

  router.patch('/:id/pay-by', requirePermission('payments:collect'), async (req, res) => {
    const { payByDate } = payBySchema.parse(req.body);
    const id = objectIdSchema.parse(req.params.id);
    if (payByDate !== null && payByDate < shopToday(env.SHOP_TIMEZONE)) {
      throw new AppError(400, 'DATE_IN_PAST', 'Choose today or a later date');
    }
    const customer = await setPayByDate(id, payByDate);
    await recordAudit(req, {
      action: 'customer.pay_by',
      entityType: 'customer',
      entityId: id,
      details: { payByDate },
    });
    res.json({ customer: toPublicCustomer(customer) });
  });

  router.post('/:id/payments', requirePermission('payments:collect'), async (req, res) => {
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

  return router;
}
