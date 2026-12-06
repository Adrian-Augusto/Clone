import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { friendlyMessage } from '../utils/errors';

export function createLimiter(windowSeconds: number, max: number): RequestHandler {
  return rateLimit({
    windowMs: windowSeconds * 1000,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: friendlyMessage('RATE_LIMITED') } });
    },
  });
}
