import { Router } from 'express';
import { z } from 'zod';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { recordAudit } from '../services/audit.js';
import { createUser, hashPassword, toPublicUser } from '../services/users.js';
import { AppError, notFound } from '../utils/errors.js';
import {
  displayNameSchema,
  objectIdSchema,
  passwordSchema,
  roleSchema,
  usernameSchema,
} from '../utils/schemas.js';

const createSchema = z.strictObject({
  username: usernameSchema,
  displayName: displayNameSchema,
  password: passwordSchema,
  role: roleSchema,
});

const updateSchema = z
  .strictObject({
    displayName: displayNameSchema.optional(),
    role: roleSchema.optional(),
    active: z.boolean().optional(),
    password: passwordSchema.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Nothing to update');

export const userRoutes = Router();

userRoutes.get('/', async (_req, res) => {
  const users = await User.find().sort({ createdAt: 1 });
  res.json({ users: users.map(toPublicUser) });
});

userRoutes.post('/', async (req, res) => {
  const user = toPublicUser(await createUser(createSchema.parse(req.body)));
  await recordAudit(req, {
    action: 'user.create',
    entityType: 'user',
    entityId: user.id,
    details: { username: user.username, role: user.role },
  });
  res.status(201).json({ user });
});

userRoutes.patch('/:id', async (req, res) => {
  const id = objectIdSchema.parse(req.params.id);
  const { password, ...changes } = updateSchema.parse(req.body);

  const user = await User.findById(id);
  if (!user) throw notFound('User');

  // Stops the owner from locking themselves out of the system.
  const changesOwnAccess =
    (changes.role !== undefined && changes.role !== user.role) || changes.active === false;
  if (id === req.auth!.id && changesOwnAccess) {
    throw new AppError(400, 'CANNOT_CHANGE_OWN_ACCESS', 'You cannot change your own access');
  }

  // Turning a waiting account on is what approves it.
  const approved = user.pending && changes.active === true;
  user.set(changes);
  if (approved) user.pending = false;
  if (password) user.passwordHash = await hashPassword(password);
  await user.save();

  // Sign the user out everywhere when their access or password changes.
  if (password || changes.role !== undefined || changes.active !== undefined) {
    await Session.deleteMany({ userId: user._id });
  }

  await recordAudit(req, {
    action: 'user.update',
    entityType: 'user',
    entityId: id,
    details: { ...changes, passwordReset: Boolean(password), ...(approved && { approved }) },
  });
  res.json({ user: toPublicUser(user) });
});

// Rejecting a sign-up. Only waiting accounts can be deleted; used ones are deactivated
// instead, because bills and history refer to them.
userRoutes.delete('/:id', async (req, res) => {
  const id = objectIdSchema.parse(req.params.id);
  const user = await User.findOneAndDelete({ _id: id, pending: true });
  if (!user) throw notFound('Waiting account');
  await recordAudit(req, {
    action: 'user.reject',
    entityType: 'user',
    entityId: id,
    details: { username: user.username },
  });
  res.status(204).end();
});
