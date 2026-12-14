import { Router } from 'express';
import { z } from 'zod';
import { AuditLog } from '../models/AuditLog.js';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const auditLogRoutes = Router();

auditLogRoutes.get('/', async (req, res) => {
  const { limit } = querySchema.parse(req.query);
  const logs = await AuditLog.find().sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
  res.json({ logs });
});
