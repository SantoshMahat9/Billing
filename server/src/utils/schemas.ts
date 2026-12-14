import { z } from 'zod';
import { ROLES } from './permissions.js';

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._@-]{3,60}$/, 'Use 3-60 letters, numbers, dot, dash, underscore or @');

// bcrypt ignores everything after 72 bytes, so longer passwords are rejected.
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((p) => Buffer.byteLength(p, 'utf8') <= 72, 'Password is too long');

export const displayNameSchema = z.string().trim().min(1).max(80);
export const roleSchema = z.enum(ROLES);
export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');

/** One per form submit; sending it again returns what was saved the first time. */
export const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9-]{16,64}$/, 'Invalid key');

const threeDecimals = (n: number) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6;

export const quantitySchema = z.number().gt(0).max(100_000).refine(threeDecimals, 'Use at most 3 decimal places');
export const countSchema = z.number().min(0).max(10_000_000).refine(threeDecimals, 'Use at most 3 decimal places');

// Spaces and dashes are removed, so "98765 43210" and "98765-43210" match.
export const phoneSchema = z
  .string()
  .transform((p) => p.replace(/[\s-]/g, ''))
  .pipe(z.union([z.literal(''), z.string().regex(/^\+?\d{7,15}$/, 'Enter a valid phone number')]));

export const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const dateRangeSchema = {
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
};
