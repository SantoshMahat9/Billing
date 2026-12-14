import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { Supplier } from '../models/Supplier.js';
import { SUPPLIER_CORRECTIONS, SUPPLIER_PAY_METHODS } from '../models/SupplierPayment.js';
import { recordAudit } from '../services/audit.js';
import {
  findSupplier,
  isCorrection,
  paySupplier,
  setOpeningBalance,
  supplierDues,
  supplierLedger,
  toPublicSupplier,
  toPublicSupplierPayment,
} from '../services/suppliers.js';
import { AppError, isDuplicateKey, notFound } from '../utils/errors.js';
import { escapeRegex, idempotencyKeySchema, objectIdSchema, phoneSchema } from '../utils/schemas.js';

const fields = {
  name: z.string().trim().min(1).max(100),
  phone: phoneSchema,
  address: z.string().trim().max(300),
  notes: z.string().trim().max(500),
};

const MAX_AMOUNT = 1_000_000_000;

const createSchema = z.strictObject({
  openingBalancePaise: z.number().int().min(0).max(MAX_AMOUNT).default(0),
  name: fields.name,
  phone: fields.phone.default(''),
  address: fields.address.default(''),
  notes: fields.notes.default(''),
});

const updateSchema = z
  .strictObject({ ...fields, active: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to update');

const openingSchema = z.strictObject({ amountPaise: z.number().int().min(1).max(MAX_AMOUNT) });

const paymentSchema = z
  .strictObject({
    idempotencyKey: idempotencyKeySchema,
    amountPaise: z.number().int().min(1).max(MAX_AMOUNT),
    method: z.enum([...SUPPLIER_PAY_METHODS, ...SUPPLIER_CORRECTIONS]),
    reference: z.string().trim().max(50).optional(),
    note: z.string().trim().max(200).optional(),
  })
  // Changing a debt without paying must be explained.
  .refine((p) => !isCorrection(p.method) || p.note, 'Write the reason in the note');

const listSchema = z.object({
  due: z.enum(['0', '1']).default('0'),
  search: z.string().trim().max(100).default(''),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
});

const supplierExists = (error: unknown) =>
  isDuplicateKey(error) ? new AppError(409, 'SUPPLIER_EXISTS', 'A supplier with this name already exists') : error;

const LIST_LIMIT = 500;

export const supplierRoutes = Router();
supplierRoutes.use(requirePermission('purchases:create'));

supplierRoutes.get('/', async (req, res) => {
  const { search, status, due } = listSchema.parse(req.query);
  const filter: Record<string, unknown> = {};
  // Money owed to a deactivated supplier is still owed, so it is listed too.
  if (due === '1') filter.balancePaise = { $gt: 0 };
  else if (status !== 'all') filter.active = status === 'active';
  if (search) {
    const digits = search.replace(/\D/g, '');
    filter.$or = [
      { name: new RegExp(escapeRegex(search), 'i') },
      ...(digits.length >= 3 ? [{ phone: new RegExp(digits) }] : []),
    ];
  }
  const [suppliers, dues] = await Promise.all([
    Supplier.find(filter)
      .collation({ locale: 'en' })
      .sort(due === '1' ? { balancePaise: -1, _id: 1 } : { name: 1 })
      .limit(LIST_LIMIT),
    supplierDues(),
  ]);
  // The totals are across all suppliers, whatever was searched for.
  res.json({ suppliers: suppliers.map(toPublicSupplier), ...dues });
});

supplierRoutes.post('/', async (req, res) => {
  const input = createSchema.parse(req.body);
  const supplier = await Supplier.create({ ...input, balancePaise: input.openingBalancePaise }).catch((e) => {
    throw supplierExists(e);
  });
  await recordAudit(req, {
    action: 'supplier.create',
    entityType: 'supplier',
    entityId: String(supplier._id),
    details: { name: supplier.name, openingBalancePaise: supplier.openingBalancePaise },
  });
  res.status(201).json({ supplier: toPublicSupplier(supplier) });
});

supplierRoutes.patch('/:id', async (req, res) => {
  const id = objectIdSchema.parse(req.params.id);
  const changes = updateSchema.parse(req.body);
  const supplier = await Supplier.findByIdAndUpdate(id, changes, { returnDocument: 'after', runValidators: true }).catch(
    (e) => {
      throw supplierExists(e);
    },
  );
  if (!supplier) throw notFound('Supplier');
  await recordAudit(req, {
    action: 'supplier.update',
    entityType: 'supplier',
    entityId: id,
    details: { changes },
  });
  res.json({ supplier: toPublicSupplier(supplier) });
});

supplierRoutes.get('/:id/ledger', async (req, res) => {
  const supplier = await findSupplier(objectIdSchema.parse(req.params.id));
  res.json({ supplier: toPublicSupplier(supplier), ...(await supplierLedger(supplier)) });
});

supplierRoutes.post('/:id/opening-balance', async (req, res) => {
  const id = objectIdSchema.parse(req.params.id);
  const { amountPaise } = openingSchema.parse(req.body);
  const supplier = await setOpeningBalance(id, amountPaise);
  await recordAudit(req, {
    action: 'supplier.opening_balance',
    entityType: 'supplier',
    entityId: id,
    details: { name: supplier.name, openingBalancePaise: amountPaise },
  });
  res.json({ supplier: toPublicSupplier(supplier) });
});

supplierRoutes.post('/:id/payments', async (req, res) => {
  const id = objectIdSchema.parse(req.params.id);
  const input = paymentSchema.parse(req.body);
  const { payment, replayed } = await paySupplier(id, input, req.auth!);
  const supplier = await findSupplier(id);
  if (!replayed) {
    await recordAudit(req, {
      action: isCorrection(input.method) ? 'supplier.correction' : 'supplier.payment',
      entityType: 'supplier',
      entityId: id,
      details: {
        name: supplier.name,
        paymentNumber: payment.paymentNumber,
        amountPaise: payment.amountPaise,
        method: payment.method,
        ...(payment.note && { note: payment.note }),
      },
    });
  }
  res.status(replayed ? 200 : 201).json({
    payment: toPublicSupplierPayment(payment),
    replayed,
    supplier: toPublicSupplier(supplier),
  });
});
