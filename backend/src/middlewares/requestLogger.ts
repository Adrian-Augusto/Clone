import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger } from '../utils/logger';

/** Log estruturado por requisição. Não registra query string (contém assinaturas) nem corpo. */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const id = req.header('x-request-id')?.slice(0, 64) || crypto.randomUUID();
  res.setHeader('x-request-id', id);
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    logger.info({ reqId: id, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms) }, 'http');
  });
  next();
}
