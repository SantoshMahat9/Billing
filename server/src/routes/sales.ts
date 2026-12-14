import { Router, type Request } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { requirePermission } from '../middleware/auth.js';
import { Sale } from '../models/Sale.js';
import { recordAudit } from '../services/audit.js';
import { renderInvoicePdf } from '../services/invoice.js';
import { returnableItems } from '../services/returns.js';
import { SaleReturn } from '../models/SaleReturn.js';
import { createSale, customerBalanceFor, quoteSale, toPublicSale } from '../services/sales.js';
import { getSettings } from '../services/settings.js';
import { AppError, forbidden, notFound } from '../utils/errors.js';
import type { WhatsAppClient, WhatsAppConfig } from '../services/whatsapp.js';
import { messagesForSale, sendBillOnWhatsApp, toPublicMessage } from '../services/whatsappBills.js';
import { objectIdSchema } from '../utils/schemas.js';

const MAX_LINES = 200;

const quantity = z
  .number()
  .gt(0)
  .max(100_000)
  .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'Use at most 3 decimal places');

const discountPercent = z
  .number()
  .min(0)
  .max(100)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'Use at most 2 decimal places');

const cartSchema = {
  items: z
    .array(z.strictObject({ productId: objectIdSchema, quantity }))
    .min(1, 'The bill is empty')
    .max(MAX_LINES),
  discountPercent: discountPercent.default(0),
};

const quoteSchema = z.strictObject(cartSchema);

// Totals are not accepted from the browser, only the total it showed the
// customer, so a price change in between is caught instead of billed silently.
const saleSchema = z.strictObject({
  ...cartSchema,
  idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/, 'Invalid key'),
  expectedGrandTotalPaise: z.number().int().min(0),
  customerId: objectIdSchema.optional(),
  payment: z.discriminatedUnion('method', [
    z.strictObject({ method: z.literal('credit') }),
    z.strictObject({
      method: z.literal('cash'),
      cashReceivedPaise: z.number().int().min(0).max(1_000_000_000).optional(),
    }),
    z.strictObject({ method: z.literal('upi'), reference: z.string().trim().max(50).optional() }),
    // Part cash, part UPI; whatever is left becomes Udhar.
    z.strictObject({
      method: z.literal('split'),
      cashPaise: z.number().int().min(0).max(1_000_000_000),
      upiPaise: z.number().int().min(0).max(1_000_000_000),
      upiReference: z.string().trim().max(50).optional(),
    }),
  ]),
});

const PAGE_SIZE = 50;

const listSchema = z.object({
  search: z.string().trim().max(60).default(''),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  // cash / upi: bills with any part paid that way; credit: bills with any Udhar; mixed: paid more than one way.
  method: z.enum(['cash', 'upi', 'credit', 'mixed']).optional(),
  customerId: objectIdSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
});

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Anyone who bills can open the bills they made themselves (to print the
 * receipt). Other people's bills need the reprint permission.
 */
async function findVisibleSale(req: Request) {
  const sale = await Sale.findById(objectIdSchema.parse(req.params.id));
  if (!sale) throw notFound('Bill');
  if (!req.auth!.permissions.includes('sales:reprint') && String(sale.createdBy) !== req.auth!.id) {
    throw forbidden();
  }
  return sale;
}

const whatsappSendSchema = z.strictObject({
  idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/, 'Invalid key'),
  language: z.enum(['en', 'hi']),
});

export function saleRoutes(
  env: Env,
  whatsapp: { config: WhatsAppConfig; client: WhatsAppClient } | null = null,
): Router {
  const saleRoutes = Router();
  saleRoutes.use(requirePermission('sales:create'));

  // Bill history. Read only.
  saleRoutes.get('/', requirePermission('sales:reprint'), async (req, res) => {
    const { search, from, to, method, customerId, page } = listSchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (from || to) {
      filter.createdAt = { ...(from && { $gte: new Date(from) }), ...(to && { $lt: new Date(to) }) };
    }
    if (method === 'cash' || method === 'upi') filter['payments.method'] = method;
    if (method === 'credit') filter.dueAmountPaise = { $gt: 0 };
    if (method === 'mixed') filter.paymentMethod = 'mixed';
    if (customerId) filter.customerId = customerId;
    if (search) {
      const pattern = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ billNumber: pattern }, { customerName: pattern }];
    }
    const [sales, summary] = await Promise.all([
      Sale.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE),
      Sale.aggregate<{ count: number; totalPaise: number }>([
        { $match: { ...filter, ...(customerId && { customerId: new mongoose.Types.ObjectId(customerId) }) } },
        { $group: { _id: null, count: { $sum: 1 }, totalPaise: { $sum: '$grandTotalPaise' } } },
      ]),
    ]);
    res.json({
      sales: sales.map(toPublicSale),
      total: summary[0]?.count ?? 0,
      totalPaise: summary[0]?.totalPaise ?? 0,
      page,
      pageSize: PAGE_SIZE,
    });
  });

  // The saved bill as a PDF. Reprinting never creates a sale or touches stock.
  saleRoutes.get('/:id/invoice.pdf', async (req, res) => {
    const sale = await findVisibleSale(req);
    const settings = await getSettings();
    const { lang } = z.object({ lang: z.enum(['en', 'hi']).optional() }).parse(req.query);
    const pdf = await renderInvoicePdf(sale, settings, {
      language: lang ?? settings.defaultLanguage,
      timeZone: env.SHOP_TIMEZONE,
    });
    res
      .type('application/pdf')
      .set('Content-Disposition', `inline; filename="${sale.billNumber}.pdf"`)
      .set('Cache-Control', 'no-store')
      .send(pdf);
  });

  // Sends the saved bill (PDF) to its customer through the WhatsApp Cloud API.
  // Customers must have agreed. Never changes the bill or stock.
  saleRoutes.post('/:id/whatsapp', async (req, res) => {
    const { idempotencyKey, language } = whatsappSendSchema.parse(req.body);
    const sale = await findVisibleSale(req);
    if (!whatsapp) {
      throw new AppError(503, 'WHATSAPP_NOT_CONFIGURED', 'Automatic WhatsApp sending is not set up. Send it by hand instead');
    }
    const { message, replayed } = await sendBillOnWhatsApp({
      sale,
      settings: await getSettings(),
      language,
      idempotencyKey,
      user: { id: req.auth!.id, displayName: req.auth!.displayName },
      timeZone: env.SHOP_TIMEZONE,
      ...whatsapp,
    });
    if (!replayed) {
      await recordAudit(req, {
        action: 'whatsapp.send',
        entityType: 'sale',
        entityId: String(sale._id),
        details: { billNumber: sale.billNumber, status: message.status, errorCode: message.errorCode },
      });
    }
    res.status(replayed ? 200 : 201).json({ message: toPublicMessage(message), replayed });
  });

  saleRoutes.post('/quote', async (req, res) => {
    res.json({ quote: await quoteSale(quoteSchema.parse(req.body), req.auth!) });
  });

  saleRoutes.post('/', async (req, res) => {
    const input = saleSchema.parse(req.body);
    const { sale, replayed } = await createSale(input, req.auth!);
    if (!replayed) {
      await recordAudit(req, {
        action: 'sale.create',
        entityType: 'sale',
        entityId: String(sale._id),
        details: {
          billNumber: sale.billNumber,
          grandTotalPaise: sale.grandTotalPaise,
          paymentMethod: sale.paymentMethod,
          ...(sale.paymentMethod === 'mixed' && {
            payments: sale.payments.map((p) => ({ method: p.method, amountPaise: p.amountPaise })),
            dueAmountPaise: sale.dueAmountPaise,
          }),
          ...(sale.customerName && { customerName: sale.customerName }),
          ...(sale.discountPercent > 0 && {
            discountPercent: sale.discountPercent,
            discountAmountPaise: sale.discountAmountPaise,
          }),
        },
      });
    }
    res.status(replayed ? 200 : 201).json({
      sale: toPublicSale(sale),
      replayed,
      customerBalancePaise: await customerBalanceFor(sale),
    });
  });

  saleRoutes.get('/:id', async (req, res) => {
    const sale = await findVisibleSale(req);
    const returns = await SaleReturn.find({ saleId: sale._id }).sort({ createdAt: 1 });
    res.json({
      sale: toPublicSale(sale),
      returns: returns.map((r) => ({
        id: String(r._id),
        returnNumber: r.returnNumber,
        refundPaise: r.refundPaise,
        refundMethod: r.refundMethod,
        createdAt: r.createdAt,
      })),
      // What can still come back, for people who record returns.
      ...(req.auth!.permissions.includes('returns:create') && { returnable: await returnableItems(sale) }),
      whatsappMessages: await messagesForSale(sale._id),
    });
  });

  return saleRoutes;
}
