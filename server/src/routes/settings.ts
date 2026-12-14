import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { LANGUAGES } from '../models/Settings.js';
import { recordAudit } from '../services/audit.js';
import { getSettings } from '../services/settings.js';

const updateSchema = z
  .strictObject({
    shopName: z.string().trim().max(120),
    address: z.string().trim().max(300),
    phone: z.string().trim().max(20),
    invoicePrefix: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{1,10}$/, 'Use 1-10 letters, numbers or dashes'),
    invoiceFooter: z.string().trim().max(300),
    defaultLanguage: z.enum(LANGUAGES),
    maxDiscountPercent: z.number().min(0).max(100),
    billingStaffCanDiscount: z.boolean(),
    billingStaffCanGiveUdhar: z.boolean(),
    billingStaffCanReturn: z.boolean(),
    roundBills: z.boolean(),
    receiptWidthMm: z.union([z.literal(58), z.literal(80)]),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to update');

function toPublicSettings(settings: Awaited<ReturnType<typeof getSettings>>) {
  const { _id, __v, createdAt, updatedAt, ...fields } = settings.toObject();
  return fields;
}

export const settingsRoutes = Router();

// All signed-in users need the shop name and discount limit.
settingsRoutes.get('/', async (_req, res) => {
  res.json({ settings: toPublicSettings(await getSettings()) });
});

settingsRoutes.patch('/', requirePermission('settings:manage'), async (req, res) => {
  const changes = updateSchema.parse(req.body);
  const settings = await getSettings();
  const before = toPublicSettings(settings);

  settings.set(changes);
  await settings.save();

  const changed = Object.fromEntries(
    Object.entries(changes)
      .filter(([key, value]) => before[key as keyof typeof before] !== value)
      .map(([key, value]) => [key, { from: before[key as keyof typeof before], to: value }]),
  );
  await recordAudit(req, { action: 'settings.update', entityType: 'settings', details: changed });
  res.json({ settings: toPublicSettings(settings) });
});
