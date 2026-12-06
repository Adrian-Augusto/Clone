import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError, friendlyMessage } from '../utils/errors';
import { logger } from '../utils/logger';

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Recurso não encontrado.' } });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (err instanceof AppError) {
    if (err.status >= 500) logger.error({ code: err.code, detail: err.detail, path: req.path }, 'erro de aplicação');
    else logger.info({ code: err.code, detail: err.detail, path: req.path }, 'requisição recusada');
    res.status(err.status).json({ error: { code: err.code, message: err.userMessage } });
    return;
  }
  if (err instanceof ZodError) {
    logger.info({ issues: err.issues, path: req.path }, 'validação falhou');
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: friendlyMessage('VALIDATION_ERROR') } });
    return;
  }
  const e = err as { type?: string; status?: number };
  if (e.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'VALIDATION_ERROR', message: friendlyMessage('VALIDATION_ERROR') } });
    return;
  }
  if (e.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: friendlyMessage('VALIDATION_ERROR') } });
    return;
  }
  logger.error({ err, path: req.path }, 'erro inesperado');
  res.status(500).json({ error: { code: 'INTERNAL', message: friendlyMessage('INTERNAL') } });
}
