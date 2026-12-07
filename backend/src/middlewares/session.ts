import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AuthService } from '../services/authService';
import type { UserRecord } from '../services/repository';
import { AppError, Errors } from '../utils/errors';

declare module 'express-serve-static-core' {
  interface Request {
    user?: UserRecord;
    sessionHash?: string;
  }
}

const DEVICE_RE = /^[A-Za-z0-9-]{16,64}$/;
/** Identidades de conta têm este prefixo e só o servidor pode atribuí-lo. */
export const ACCOUNT_PREFIX = 'acct-';

export interface SessionOptions {
  secureCookies: boolean;
  allowedOrigins: string[];
  allowAnonymous: boolean;
  ttlMs: number;
}

export const cookieName = (secure: boolean): string => (secure ? '__Host-inovis_sid' : 'inovis_sid');

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export function setSessionCookie(res: Response, o: SessionOptions, token: string, expiresAt: Date): void {
  const attrs = [`${cookieName(o.secureCookies)}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Expires=${expiresAt.toUTCString()}`];
  if (o.secureCookies) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res: Response, o: SessionOptions): void {
  const attrs = [`${cookieName(o.secureCookies)}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT', 'Max-Age=0'];
  if (o.secureCookies) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Em requisições que mudam estado, o navegador precisa informar uma origem permitida (defesa contra CSRF). */
export function assertSameOrigin(req: Request, allowed: string[]): void {
  if (SAFE.has(req.method)) return;
  const origin = req.header('origin');
  if (!origin || !allowed.includes(origin)) throw Errors.forbidden();
}

/** Lê o cookie de sessão (se houver). Não exige login. */
export function sessionLoader(auth: AuthService, o: SessionOptions): RequestHandler {
  const name = cookieName(o.secureCookies);
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = readCookie(req.header('cookie'), name);
    if (!token) {
      next();
      return;
    }
    auth
      .resolve(token)
      .then((r) => {
        if (!r) {
          clearSessionCookie(res, o);
          next(Errors.authRequired());
          return;
        }
        // Com cookie de sessão, a origem é verificada em qualquer método que altere dados.
        assertSameOrigin(req, o.allowedOrigins);
        req.user = r.user;
        req.sessionHash = r.tokenHash;
        next();
      })
      .catch(next);
  };
}

export function requireUser(req: Request, _res: Response, next: NextFunction): void {
  next(req.user ? undefined : Errors.authRequired());
}

/**
 * Define `req.deviceId`. Quem está logado usa SEMPRE a identidade da conta, decidida no servidor;
 * o cabeçalho x-device-id é ignorado. Sem login, vale o cabeçalho (app anônimo), mas ele nunca
 * pode assumir a identidade de uma conta.
 */
export function identify(o: Pick<SessionOptions, 'allowAnonymous'>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.user) {
      req.deviceId = `${ACCOUNT_PREFIX}${req.user.id}`;
      next();
      return;
    }
    if (!o.allowAnonymous) {
      next(Errors.authRequired());
      return;
    }
    const v = req.header('x-device-id');
    if (!v || !DEVICE_RE.test(v) || v.toLowerCase().startsWith(ACCOUNT_PREFIX)) {
      next(new AppError('VALIDATION_ERROR', 400, 'x-device-id ausente ou inválido'));
      return;
    }
    req.deviceId = v;
    next();
  };
}
