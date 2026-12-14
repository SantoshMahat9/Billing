import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { AppError, isDuplicateKey } from '../utils/errors.js';
import type { Role } from '../utils/permissions.js';

const BCRYPT_ROUNDS = 12;

export const hashPassword = (password: string) => bcrypt.hash(password, BCRYPT_ROUNDS);

export async function createUser(input: {
  username: string;
  displayName: string;
  password: string;
  role: Role;
  active?: boolean;
  pending?: boolean;
}) {
  const { password, ...fields } = input;
  try {
    return await User.create({ ...fields, passwordHash: await hashPassword(password) });
  } catch (error) {
    if (isDuplicateKey(error)) {
      throw new AppError(409, 'USERNAME_TAKEN', 'That username is already in use');
    }
    throw error;
  }
}

// Sign-up is open to anyone who can reach the app, so the waiting list is limited.
const MAX_PENDING = 20;

/** Someone asking for an account. They cannot sign in until the owner approves. */
export async function requestAccount(input: { username: string; displayName: string; password: string }) {
  if (!(await User.exists({ role: 'owner', active: true }))) {
    throw new AppError(409, 'NO_OWNER', 'The owner account has to be created first');
  }
  if ((await User.countDocuments({ pending: true })) >= MAX_PENDING) {
    throw new AppError(409, 'SIGNUPS_FULL', 'Too many accounts are waiting for approval');
  }
  // The owner picks the real role when approving; until then the lowest one.
  return createUser({ ...input, role: 'billing_staff', active: false, pending: true });
}

/** The fields that are safe to send to the browser. */
export function toPublicUser(user: {
  _id: unknown;
  username: string;
  displayName: string;
  role: string;
  active: boolean;
  pending?: boolean | null;
}) {
  return {
    id: String(user._id),
    username: user.username,
    displayName: user.displayName,
    role: user.role as Role,
    active: user.active,
    pending: user.pending ?? false,
  };
}
