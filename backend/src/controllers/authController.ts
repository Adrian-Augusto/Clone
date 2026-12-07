import type { Request, Response } from 'express';
import { z } from 'zod';
import { toPublicUser, type AuthService } from '../services/authService';
import type { JobService } from '../services/jobService';
import { clearSessionCookie, setSessionCookie, type SessionOptions } from '../middlewares/session';
import { Errors } from '../utils/errors';

const credentials = z.object({ email: z.string().max(254), password: z.string().max(256) }).strict();
const passwordChange = z.object({ current: z.string().max(256), next: z.string().max(256) }).strict();

export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly jobs: JobService,
    private readonly opts: SessionOptions,
  ) {}

  /** Senha só trafega em HTTPS: sem HTTPS (em produção) o login fica desligado. */
  private assertSecure(): void {
    if (!this.opts.secureCookies && process.env.NODE_ENV === 'production') throw Errors.authUnavailable();
  }

  register = async (req: Request, res: Response): Promise<void> => {
    this.assertSecure();
    const b = credentials.parse(req.body);
    await this.auth.register(b.email, b.password);
    const { token, user, expiresAt } = await this.auth.login(b.email, b.password, req.ip ?? 'ip');
    setSessionCookie(res, this.opts, token, expiresAt);
    res.status(201).json({ user: toPublicUser(user) });
  };

  login = async (req: Request, res: Response): Promise<void> => {
    this.assertSecure();
    const b = credentials.parse(req.body);
    const { token, user, expiresAt } = await this.auth.login(b.email, b.password, req.ip ?? 'ip');
    setSessionCookie(res, this.opts, token, expiresAt);
    res.json({ user: toPublicUser(user) });
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    if (req.sessionHash) await this.auth.logout(req.sessionHash);
    clearSessionCookie(res, this.opts);
    res.json({ ok: true });
  };

  logoutEverywhere = async (req: Request, res: Response): Promise<void> => {
    if (req.user) await this.auth.logoutEverywhere(req.user.id);
    clearSessionCookie(res, this.opts);
    res.json({ ok: true });
  };

  me = async (req: Request, res: Response): Promise<void> => {
    const user = req.user;
    if (!user) throw Errors.authRequired();
    res.json({ user: toPublicUser(user), usage: await this.jobs.quota(req.deviceId) });
  };

  changePassword = async (req: Request, res: Response): Promise<void> => {
    const user = req.user;
    if (!user || !req.sessionHash) throw Errors.authRequired();
    const b = passwordChange.parse(req.body);
    await this.auth.changePassword(user, b.current, b.next, req.sessionHash);
    res.json({ ok: true });
  };
}
