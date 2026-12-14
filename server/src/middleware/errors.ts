import type { ErrorRequestHandler, RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../utils/errors.js';

export const unknownRoute: RequestHandler = () => {
  throw new AppError(404, 'NOT_FOUND', 'Route not found');
};

// Every error leaves the API as { error: { code, message, details? } }.
export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error instanceof z.ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Please check the values you entered',
        details: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }

  if (error instanceof AppError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }

  // Errors raised by the body parser carry their own 4xx status.
  if (typeof error?.status === 'number' && error.status >= 400 && error.status < 500) {
    res.status(error.status).json({ error: { code: 'BAD_REQUEST', message: 'Invalid request' } });
    return;
  }

  // The id lets a reported problem be found in the server logs.
  console.error(`[${req.id}] ${req.method} ${req.originalUrl.split('?')[0]}`, error);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: `Something went wrong (ref ${req.id})` } });
};
