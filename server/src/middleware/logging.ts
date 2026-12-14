import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      id: string;
    }
  }
}

/**
 * Gives every request a short id (sent back as X-Request-Id and shown with
 * server errors), and writes one log line per API request: the hosting
 * dashboard's logs are the shop's monitoring. Query strings are left out.
 */
export function requestLog(enabled: boolean): RequestHandler {
  return (req, res, next) => {
    req.id = randomUUID().slice(0, 8);
    res.setHeader('X-Request-Id', req.id);
    if (!enabled || !req.path.startsWith('/api/') || req.path === '/api/health') return next();
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      console.log(
        JSON.stringify({
          time: new Date().toISOString(),
          id: req.id,
          method: req.method,
          path: req.baseUrl + req.path,
          status: res.statusCode,
          ms: Number((process.hrtime.bigint() - started) / 1_000_000n),
          user: req.auth?.username,
        }),
      );
    });
    next();
  };
}
