import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Env } from '../config/env.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';

// Compared against when the username does not exist, so that both kinds of
// failed login take about the same time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

/** The user, if the password is right and the account is in use or waiting for approval. */
export async function checkCredentials(username: string, password: string) {
  const user = await User.findOne({ username }).select('+passwordHash');
  const matches = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  return user && matches && (user.active || user.pending) ? user : null;
}

export async function startSession(userId: string, env: Env): Promise<string> {
  const sessionId = randomUUID();
  const lifetimeSeconds = Math.round(env.SESSION_HOURS * 3600);
  await Session.create({
    _id: sessionId,
    userId,
    expiresAt: new Date(Date.now() + lifetimeSeconds * 1000),
  });
  return jwt.sign({}, env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    jwtid: sessionId,
    expiresIn: lifetimeSeconds,
  });
}

export function readToken(token: string, env: Env): { userId: string; sessionId: string } | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || !payload.sub || !payload.jti) return null;
    return { userId: payload.sub, sessionId: payload.jti };
  } catch {
    return null;
  }
}
