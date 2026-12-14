import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../middleware/auth.js';
import { Category } from '../models/Category.js';
import { recordAudit } from '../services/audit.js';
import { AppError, isDuplicateKey } from '../utils/errors.js';

const createSchema = z.strictObject({ name: z.string().trim().min(1).max(60) });

const toPublic = (category: { _id: unknown; name: string }) => ({
  id: String(category._id),
  name: category.name,
});

export const categoryRoutes = Router();

categoryRoutes.get('/', requirePermission('products:view'), async (_req, res) => {
  const categories = await Category.find().sort({ name: 1 }).collation({ locale: 'en' });
  res.json({ categories: categories.map(toPublic) });
});

categoryRoutes.post('/', requirePermission('products:manage'), async (req, res) => {
  const input = createSchema.parse(req.body);
  let category;
  try {
    category = await Category.create(input);
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw new AppError(409, 'CATEGORY_EXISTS', 'That category already exists');
  }
  await recordAudit(req, {
    action: 'category.create',
    entityType: 'category',
    entityId: String(category._id),
    details: input,
  });
  res.status(201).json({ category: toPublic(category) });
});
