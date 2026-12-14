import type { RequestHandler } from 'express';
import type { Env } from '../config/env.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { readToken } from '../services/auth.js';
import { getSettings } from '../services/settings.js';
import { toPublicUser } from '../services/users.js';
import { forbidden, unauthorized } from '../utils/errors.js';
import { permissionsFor, type Permission } from '../utils/permissions.js';

export type AuthContext = ReturnType<typeof toPublicUser> & {
  sessionId: string;
  permissions: Permission[];
};

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

// The user is re-read on every request, so deactivation and role changes
// take effect immediately.
export function requireAuth(env: Env): RequestHandler {
  return async (req, _res, next) => {
    const header = req.get('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
    const claims = token ? readToken(token, env) : null;
    if (!claims) throw unauthorized();

    const session = await Session.findById(claims.sessionId);
    if (!session || String(session.userId) !== claims.userId || session.expiresAt <= new Date()) {
      throw unauthorized();
    }

    const user = await User.findById(claims.userId);
    if (!user || !user.active) throw unauthorized();

    const publicUser = toPublicUser(user);
    req.auth = {
      ...publicUser,
      sessionId: claims.sessionId,
      permissions: permissionsFor(publicUser.role, await getSettings()),
    };
    next();
  };
}

export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) throw unauthorized();
    if (!req.auth.permissions.includes(permission)) throw forbidden();
    next();
  };
}
