import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { AppError, Errors } from '../utils/errors';
import type { Repository, UserRecord } from './repository';

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, opts: crypto.ScryptOptions) => Promise<Buffer>;

const N = 2 ** 15;
const R = 8;
const P = 1;
const KEYLEN = 64;
const SCRYPT_OPTS: crypto.ScryptOptions = { N, r: R, p: P, maxmem: 128 * 1024 * 1024 };

export const emailSchema = z.string().trim().toLowerCase().email().max(254);

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const dk = await scrypt(password, salt, KEYLEN, SCRYPT_OPTS);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${dk.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, saltB64, hashB64] = stored.split('$');
  if (alg !== 'scrypt' || !n || !r || !p || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const dk = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 128 * 1024 * 1024,
  });
  return dk.length === expected.length && crypto.timingSafeEqual(dk, expected);
}

export const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

export function isPro(u: Pick<UserRecord, 'plan' | 'proUntil'>, now = new Date()): boolean {
  return u.plan === 'pro' && (!u.proUntil || u.proUntil.getTime() > now.getTime());
}

export interface PublicUser {
  id: string;
  email: string;
  plan: 'free' | 'pro';
  proUntil?: string;
}

export function toPublicUser(u: UserRecord, now = new Date()): PublicUser {
  const pro = isPro(u, now);
  return {
    id: u.id,
    email: u.email,
    plan: pro ? 'pro' : 'free',
    ...(pro && u.proUntil ? { proUntil: u.proUntil.toISOString() } : {}),
  };
}

/** Limita tentativas de login por e-mail e por IP (memória do processo; a API roda em uma instância). */
export class LoginThrottle {
  private readonly hits = new Map<string, { count: number; first: number }>();
  constructor(
    private readonly windowMs = 15 * 60_000,
    private readonly maxPerEmail = 5,
    private readonly maxPerIp = 30,
  ) {}

  private bump(key: string, now: number): number {
    const cur = this.hits.get(key);
    if (!cur || now - cur.first > this.windowMs) {
      this.hits.set(key, { count: 1, first: now });
      return 1;
    }
    cur.count++;
    return cur.count;
  }

  private count(key: string, now: number): number {
    const cur = this.hits.get(key);
    return cur && now - cur.first <= this.windowMs ? cur.count : 0;
  }

  isBlocked(email: string, ip: string, now = Date.now()): boolean {
    return this.count(`e:${email}`, now) >= this.maxPerEmail || this.count(`i:${ip}`, now) >= this.maxPerIp;
  }

  fail(email: string, ip: string, now = Date.now()): void {
    this.bump(`e:${email}`, now);
    this.bump(`i:${ip}`, now);
    if (this.hits.size > 50_000) this.sweep(now);
  }

  success(email: string): void {
    this.hits.delete(`e:${email}`);
  }

  private sweep(now: number): void {
    for (const [k, v] of this.hits) if (now - v.first > this.windowMs) this.hits.delete(k);
  }
}

export interface AuthDeps {
  repo: Repository;
  sessionTtlMs: number;
  throttle?: LoginThrottle;
}

// Hash fictício: gasta o mesmo tempo quando o e-mail não existe (evita revelar contas pelo tempo de resposta).
let dummyHash: Promise<string> | undefined;

export class AuthService {
  private readonly throttle: LoginThrottle;
  constructor(private readonly d: AuthDeps) {
    this.throttle = d.throttle ?? new LoginThrottle();
  }

  private validatePassword(password: string, email: string): void {
    if (typeof password !== 'string' || password.length < 10 || password.length > 128 || password.toLowerCase() === email) {
      throw Errors.weakPassword();
    }
  }

  async register(emailRaw: string, password: string): Promise<UserRecord> {
    const email = emailSchema.parse(emailRaw);
    this.validatePassword(password, email);
    const user = await this.d.repo.createUser({
      id: crypto.randomUUID(),
      email,
      passwordHash: await hashPassword(password),
      plan: 'free',
      createdAt: new Date(),
    });
    if (!user) throw Errors.emailTaken();
    return user;
  }

  async login(emailRaw: string, password: string, ip: string): Promise<{ token: string; user: UserRecord; expiresAt: Date }> {
    const parsed = emailSchema.safeParse(emailRaw);
    const email = parsed.success ? parsed.data : String(emailRaw).slice(0, 254).toLowerCase();
    if (this.throttle.isBlocked(email, ip)) throw new AppError('RATE_LIMITED', 429, 'tentativas de login');
    const user = parsed.success ? await this.d.repo.getUserByEmail(email) : undefined;
    dummyHash ??= hashPassword('senha-ficticia-para-igualar-tempo');
    const ok = await verifyPassword(typeof password === 'string' ? password.slice(0, 256) : '', user?.passwordHash ?? (await dummyHash));
    if (!user || !ok) {
      this.throttle.fail(email, ip);
      throw Errors.invalidCredentials();
    }
    this.throttle.success(email);
    return { ...(await this.createSession(user.id)), user };
  }

  async createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.d.sessionTtlMs);
    await this.d.repo.insertSession({ tokenHash: hashToken(token), userId, createdAt: now, expiresAt });
    return { token, expiresAt };
  }

  /** Devolve a conta da sessão, ou undefined se o token for inválido/expirado. */
  async resolve(token: string): Promise<{ user: UserRecord; tokenHash: string } | undefined> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    const tokenHash = hashToken(token);
    const s = await this.d.repo.getSession(tokenHash);
    if (!s) return undefined;
    if (s.expiresAt.getTime() <= Date.now()) {
      await this.d.repo.deleteSession(tokenHash);
      return undefined;
    }
    const user = await this.d.repo.getUserById(s.userId);
    return user ? { user, tokenHash } : undefined;
  }

  logout(tokenHash: string): Promise<void> {
    return this.d.repo.deleteSession(tokenHash);
  }

  logoutEverywhere(userId: string): Promise<number> {
    return this.d.repo.deleteUserSessions(userId);
  }

  async changePassword(user: UserRecord, current: string, next: string, keepTokenHash: string): Promise<void> {
    if (!(await verifyPassword(current, user.passwordHash))) throw Errors.invalidCredentials();
    this.validatePassword(next, user.email);
    await this.d.repo.setUserPassword(user.id, await hashPassword(next));
    // Troca de senha derruba todas as outras sessões.
    await this.d.repo.deleteUserSessions(user.id, keepTokenHash);
  }
}
