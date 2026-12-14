import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { Session } from '../models/Session.js';
import { recordAudit } from '../services/audit.js';
import { checkCredentials, startSession } from '../services/auth.js';
import { getSettings } from '../services/settings.js';
import { requestAccount, toPublicUser } from '../services/users.js';
import { AppError } from '../utils/errors.js';
import { permissionsFor } from '../utils/permissions.js';
import { displayNameSchema, passwordSchema, usernameSchema } from '../utils/schemas.js';

const loginSchema = z.strictObject({
  username: z.string().trim().toLowerCase().min(1).max(60),
  password: z.string().min(1).max(200),
});

// No role here: the owner decides it when approving.
const signupSchema = z.strictObject({
  username: usernameSchema,
  displayName: displayNameSchema,
  password: passwordSchema,
});

export function authRoutes(env: Env): Router {
  const router = Router();

  // 10 failed attempts per 15 minutes from one address.
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skipSuccessfulRequests: true,
    // 403 = right password, waiting for approval. Checking again is not guessing.
    requestWasSuccessful: (_req, res) => res.statusCode < 400 || res.statusCode === 403,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: () => {
      throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Try again in 15 minutes');
    },
  });

  const signupLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: () => {
      throw new AppError(429, 'TOO_MANY_SIGNUPS', 'Too many attempts. Try again in an hour');
    },
  });

  router.post('/signup', signupLimiter, async (req, res) => {
    const user = toPublicUser(await requestAccount(signupSchema.parse(req.body)));
    await recordAudit(req, {
      action: 'user.signup',
      entityType: 'user',
      entityId: user.id,
      details: { username: user.username },
    });
    res.status(201).json({ pending: true });
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const { username, password } = loginSchema.parse(req.body);
    const user = await checkCredentials(username, password);
    if (!user) {
      await recordAudit(req, { action: 'auth.login_failed', details: { username } });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Wrong username or password');
    }

    if (user.pending) {
      throw new AppError(403, 'ACCOUNT_PENDING', 'The owner has not approved this account yet');
    }

    const publicUser = toPublicUser(user);
    const token = await startSession(publicUser.id, env);
    await recordAudit(req, { action: 'auth.login', actor: publicUser });
    res.json({
      token,
      user: publicUser,
      permissions: permissionsFor(publicUser.role, await getSettings()),
    });
  });

  router.post('/logout', requireAuth(env), async (req, res) => {
    await Session.deleteOne({ _id: req.auth!.sessionId });
    await recordAudit(req, { action: 'auth.logout' });
    res.status(204).end();
  });

  router.get('/me', requireAuth(env), (req, res) => {
    const { sessionId: _, permissions, ...user } = req.auth!;
    res.json({ user, permissions });
  });

  return router;
}
