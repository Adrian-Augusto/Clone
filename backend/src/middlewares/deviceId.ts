import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/errors';

const DEVICE_RE = /^[A-Za-z0-9-]{16,64}$/;

declare module 'express-serve-static-core' {
  interface Request {
    deviceId: string;
  }
}

/** Identificador anônimo gerado pelo app. Não é credencial: só separa históricos e limites. */
export function requireDeviceId(req: Request, _res: Response, next: NextFunction): void {
  const v = req.header('x-device-id');
  if (!v || !DEVICE_RE.test(v)) {
    next(new AppError('VALIDATION_ERROR', 400, 'x-device-id ausente ou inválido'));
    return;
  }
  req.deviceId = v;
  next();
}
