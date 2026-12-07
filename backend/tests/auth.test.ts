import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { hashToken, verifyPassword, hashPassword } from '../src/services/authService';
import { nextReset, startOfDay } from '../src/utils/quota';
import { DEVICE, createStack, tt } from './helpers/stack';
import { waitFor } from './helpers/media';

const stacks: Array<{ dispose: () => Promise<void> }> = [];
afterEach(async () => { await Promise.all(stacks.splice(0).map((s) => s.dispose())); });
const make = async (o = {}) => { const s = await createStack(o); stacks.push(s); return s; };

const ORIGIN = 'https://inovis.test';
const PW = 'uma-senha-bem-longa-123';
type Stack = Awaited<ReturnType<typeof make>>;

const post = (s: Stack, url: string, body?: object, cookie?: string, origin: string | null = ORIGIN) => {
  let r = request(s.app).post(url);
  if (origin) r = r.set('Origin', origin);
  if (cookie) r = r.set('Cookie', cookie);
  return body ? r.send(body) : r;
};
const cookieOf = (res: request.Response): string => {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined)?.[0] ?? '';
  return raw.split(';')[0] as string;
};
async function signup(s: Stack, email = 'ana@exemplo.com') {
  const r = await post(s, '/api/v1/auth/register', { email, password: PW });
  expect(r.status).toBe(201);
  return { cookie: cookieOf(r), res: r };
}
const get = (s: Stack, url: string, cookie?: string) => {
  const r = request(s.app).get(url);
  return cookie ? r.set('Cookie', cookie) : r;
};

describe('cadastro e sessão', () => {
  it('cria conta e entrega cookie HttpOnly, Secure, SameSite=Strict (nome __Host-)', async () => {
    const s = await make();
    const { res } = await signup(s);
    const raw = (res.headers['set-cookie'] as unknown as string[])[0] as string;
    expect(raw).toMatch(/^__Host-inovis_sid=[A-Za-z0-9_-]{43};/);
    expect(raw).toMatch(/HttpOnly/);
    expect(raw).toMatch(/Secure/);
    expect(raw).toMatch(/SameSite=Strict/);
    expect(raw).toMatch(/Path=\//);
    expect(raw).not.toMatch(/Domain=/i);
    expect(res.body.user).toMatchObject({ email: 'ana@exemplo.com', plan: 'free' });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash|scrypt/i);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('guarda só o hash do token e um hash scrypt da senha', async () => {
    const s = await make();
    const { cookie } = await signup(s);
    const token = cookie.split('=')[1] as string;
    expect([...s.repo.sessions.keys()]).toEqual([hashToken(token)]);
    expect(s.repo.sessions.has(token)).toBe(false);
    const u = [...s.repo.users.values()][0]!;
    expect(u.passwordHash.startsWith('scrypt$')).toBe(true);
    expect(u.passwordHash).not.toContain(PW);
    expect(await verifyPassword(PW, u.passwordHash)).toBe(true);
    expect(await verifyPassword(PW + 'x', u.passwordHash)).toBe(false);
  });

  it('hash com sal: a mesma senha gera hashes diferentes', async () => {
    expect(await hashPassword(PW)).not.toBe(await hashPassword(PW));
  });

  it('rejeita senha fraca, e-mail inválido e e-mail repetido', async () => {
    const s = await make();
    expect((await post(s, '/api/v1/auth/register', { email: 'a@b.co', password: 'curta' })).body.error.code).toBe('WEAK_PASSWORD');
    expect((await post(s, '/api/v1/auth/register', { email: 'a@b.co', password: 'a@b.co' })).status).toBe(400);
    expect((await post(s, '/api/v1/auth/register', { email: 'nao-e-email', password: PW })).status).toBe(400);
    await signup(s, 'Dup@Exemplo.com');
    const again = await post(s, '/api/v1/auth/register', { email: 'dup@exemplo.COM', password: PW });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('login: erro igual para e-mail inexistente e senha errada', async () => {
    const s = await make();
    await signup(s);
    const a = await post(s, '/api/v1/auth/login', { email: 'ana@exemplo.com', password: 'senha-errada-123' });
    const b = await post(s, '/api/v1/auth/login', { email: 'ninguem@exemplo.com', password: 'senha-errada-123' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body).toEqual(b.body);
    const ok = await post(s, '/api/v1/auth/login', { email: ' ANA@exemplo.com ', password: PW });
    expect(ok.status).toBe(200);
    expect(cookieOf(ok)).toMatch(/^__Host-inovis_sid=/);
  });

  it('bloqueia tentativas repetidas, mesmo com a senha certa depois', async () => {
    const s = await make();
    await signup(s);
    for (let i = 0; i < 5; i++) {
      expect((await post(s, '/api/v1/auth/login', { email: 'ana@exemplo.com', password: 'errada-errada-1' })).status).toBe(401);
    }
    const blocked = await post(s, '/api/v1/auth/login', { email: 'ana@exemplo.com', password: PW });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('/me exige sessão válida; token inventado é recusado e o cookie é limpo', async () => {
    const s = await make();
    expect((await get(s, '/api/v1/auth/me')).status).toBe(401);
    const fake = await get(s, '/api/v1/auth/me', `__Host-inovis_sid=${'A'.repeat(43)}`);
    expect(fake.status).toBe(401);
    expect((fake.headers['set-cookie'] as unknown as string[])[0]).toMatch(/Max-Age=0/);
    const { cookie } = await signup(s);
    const me = await get(s, '/api/v1/auth/me', cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('ana@exemplo.com');
    expect(me.body.usage).toMatchObject({ used: 0 });
  });

  it('sessão expirada no servidor não vale mais', async () => {
    const s = await make();
    const { cookie } = await signup(s);
    for (const sess of s.repo.sessions.values()) sess.expiresAt = new Date(Date.now() - 1000);
    expect((await get(s, '/api/v1/auth/me', cookie)).status).toBe(401);
    expect(s.repo.sessions.size).toBe(0);
  });

  it('logout apaga a sessão no servidor e limpa o cookie', async () => {
    const s = await make();
    const { cookie } = await signup(s);
    const out = await post(s, '/api/v1/auth/logout', undefined, cookie);
    expect(out.status).toBe(200);
    expect((out.headers['set-cookie'] as unknown as string[])[0]).toMatch(/Max-Age=0/);
    expect(s.repo.sessions.size).toBe(0);
    expect((await get(s, '/api/v1/auth/me', cookie)).status).toBe(401);
  });

  it('sair de todos os aparelhos derruba todas as sessões', async () => {
    const s = await make();
    const a = await signup(s);
    const b = cookieOf(await post(s, '/api/v1/auth/login', { email: 'ana@exemplo.com', password: PW }));
    expect(s.repo.sessions.size).toBe(2);
    expect((await post(s, '/api/v1/auth/logout-all', undefined, a.cookie)).status).toBe(200);
    expect((await get(s, '/api/v1/auth/me', b)).status).toBe(401);
  });

  it('trocar a senha derruba as outras sessões e mantém a atual', async () => {
    const s = await make();
    const a = await signup(s);
    const b = cookieOf(await post(s, '/api/v1/auth/login', { email: 'ana@exemplo.com', password: PW }));
    const bad = await post(s, '/api/v1/auth/password', { current: 'errada-errada-1', next: 'nova-senha-bem-longa-9' }, a.cookie);
    expect(bad.status).toBe(401);
    const ok = await post(s, '/api/v1/auth/password', { current: PW, next: 'nova-senha-bem-longa-9' }, a.cookie);
    expect(ok.status).toBe(200);
    expect((await get(s, '/api/v1/auth/me', a.cookie)).status).toBe(200);
    expect((await get(s, '/api/v1/auth/me', b)).status).toBe(401);
    expect((await post(s, '/api/v1/auth/login', { email: 'ana@exemplo.com', password: PW })).status).toBe(401);
    expect((await post(s, '/api/v1/auth/login', { email: 'ana@exemplo.com', password: 'nova-senha-bem-longa-9' })).status).toBe(200);
  });
});

describe('proteção contra CSRF', () => {
  it('POST sem Origin ou com Origin de outro site é recusado (login, cadastro, logout, download)', async () => {
    const s = await make();
    const { cookie } = await signup(s);
    for (const origin of [null, 'https://site-malicioso.test', 'http://inovis.test']) {
      expect((await post(s, '/api/v1/auth/login', { email: 'ana@exemplo.com', password: PW }, undefined, origin)).status).toBe(403);
      expect((await post(s, '/api/v1/auth/register', { email: 'x@exemplo.com', password: PW }, undefined, origin)).status).toBe(403);
      expect((await post(s, '/api/v1/auth/logout', undefined, cookie, origin)).status).toBe(403);
      expect((await post(s, '/api/v1/media/analyze', { url: tt('someone') }, cookie, origin)).status).toBe(403);
    }
    expect(s.repo.sessions.size).toBe(1);
  });
});

describe('identidade decidida no servidor (não confia no front)', () => {
  it('logado: x-device-id é ignorado e a conta é a dona dos downloads', async () => {
    const s = await make();
    s.runner.start();
    const { cookie } = await signup(s);
    const userId = [...s.repo.users.keys()][0]!;
    const an = await post(s, '/api/v1/media/analyze', { url: tt('someone') }, cookie).set('x-device-id', DEVICE);
    expect(an.status).toBe(200);
    const dl = await post(s, '/api/v1/media/download', { analysisId: an.body.analysisId, format: 'mp4', quality: 'best' }, cookie).set('x-device-id', DEVICE);
    expect(dl.status).toBe(202);
    expect(s.repo.jobs.get(dl.body.id)!.deviceId).toBe(`acct-${userId}`);
    // o mesmo cabeçalho, sem cookie, é outra identidade e não enxerga o job
    expect((await request(s.app).get(`/api/v1/media/jobs/${dl.body.id}`).set('x-device-id', DEVICE)).status).toBe(404);
  });

  it('anônimo não consegue assumir a identidade de uma conta pelo cabeçalho', async () => {
    const s = await make();
    await signup(s);
    const userId = [...s.repo.users.keys()][0]!;
    const r = await request(s.app).get('/api/v1/media/jobs').set('x-device-id', `acct-${userId}`);
    expect(r.status).toBe(400);
    expect((await request(s.app).get('/api/v1/media/jobs').set('x-device-id', 'ACCT-' + userId)).status).toBe(400);
  });

  it('com ALLOW_ANONYMOUS=false só quem tem login usa a API', async () => {
    const s = await make({ allowAnonymous: false });
    expect((await request(s.app).get('/api/v1/media/jobs').set('x-device-id', DEVICE)).status).toBe(401);
    const { cookie } = await signup(s);
    expect((await get(s, '/api/v1/media/jobs', cookie)).status).toBe(200);
  });
});

describe('cota diária de downloads', () => {
  const quota = { freeDailyLimit: 2, deviceDailyLimit: 1, timeZone: 'America/Sao_Paulo' };
  async function download(s: Stack, cookie: string, user: string) {
    const an = await post(s, '/api/v1/media/analyze', { url: tt(user, String(Math.floor(Math.random() * 1e9) + 1e12)) }, cookie);
    return post(s, '/api/v1/media/download', { analysisId: an.body.analysisId, format: 'mp4', quality: 'best' }, cookie);
  }

  it('conta grátis: 2 por dia, o 3º é recusado pelo servidor', async () => {
    const s = await make({ quota });
    const { cookie } = await signup(s);
    expect((await download(s, cookie, 'someone')).status).toBe(202);
    expect((await download(s, cookie, 'someone')).status).toBe(202);
    const third = await download(s, cookie, 'someone');
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('DAILY_LIMIT_REACHED');
    const me = await get(s, '/api/v1/auth/me', cookie);
    expect(me.body.usage).toMatchObject({ used: 2, limit: 2 });
    expect(new Date(me.body.usage.resetsAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('download que falha ou é cancelado não gasta a cota', async () => {
    const s = await make({ quota });
    const { cookie } = await signup(s);
    const a = await download(s, cookie, 'someone');
    expect(a.status).toBe(202);
    const c = await post(s, '/api/v1/media/jobs/x', undefined, cookie); // rota inexistente: só garante 404
    expect(c.status).toBe(404);
    await request(s.app).delete(`/api/v1/media/jobs/${a.body.id}`).set('Origin', ORIGIN).set('Cookie', cookie);
    expect((await get(s, '/api/v1/auth/me', cookie)).body.usage.used).toBe(0);
    s.runner.start();
    const f = await download(s, cookie, 'corrupt');
    expect(f.status).toBe(202);
    await waitFor(async () => (await get(s, `/api/v1/media/jobs/${f.body.id}`, cookie)).body.status === 'failed');
    expect((await get(s, '/api/v1/auth/me', cookie)).body.usage.used).toBe(0);
  });

  it('pedidos simultâneos não passam do limite', async () => {
    const s = await make({ quota });
    const { cookie } = await signup(s);
    const analyses = await Promise.all(
      [1, 2, 3, 4, 5].map((i) => post(s, '/api/v1/media/analyze', { url: tt('someone', String(1_000_000_000_000 + i)) }, cookie)),
    );
    const results = await Promise.all(
      analyses.map((an) => post(s, '/api/v1/media/download', { analysisId: an.body.analysisId, format: 'mp4', quality: 'best' }, cookie)),
    );
    expect(results.filter((r) => r.status === 202).length).toBeLessThanOrEqual(2);
    expect((await get(s, '/api/v1/auth/me', cookie)).body.usage.used).toBeLessThanOrEqual(2);
  });

  it('conta Pro não tem limite; Pro vencida volta ao grátis', async () => {
    const s = await make({ quota });
    const { cookie } = await signup(s);
    const id = [...s.repo.users.keys()][0]!;
    await s.repo.setUserBilling(id, { plan: 'pro', proUntil: new Date(Date.now() + 86_400_000) });
    for (let i = 0; i < 3; i++) expect((await download(s, cookie, 'someone')).status).toBe(202);
    expect((await get(s, '/api/v1/auth/me', cookie)).body.usage.limit).toBeNull();
    await s.repo.setUserBilling(id, { plan: 'pro', proUntil: new Date(Date.now() - 1000) });
    expect((await get(s, '/api/v1/auth/me', cookie)).body.user.plan).toBe('free');
    expect((await download(s, cookie, 'someone')).status).toBe(429);
  });

  it('aparelho anônimo tem limite próprio', async () => {
    const s = await make({ quota });
    const h = { 'x-device-id': DEVICE };
    const go = async (u: string) => {
      const an = await request(s.app).post('/api/v1/media/analyze').set(h).send({ url: tt('someone', u) });
      return request(s.app).post('/api/v1/media/download').set(h).send({ analysisId: an.body.analysisId, format: 'mp4', quality: 'best' });
    };
    expect((await go('1111111111111')).status).toBe(202);
    expect((await go('2222222222222')).body.error.code).toBe('DAILY_LIMIT_REACHED');
    expect((await request(s.app).get('/api/v1/media/quota').set(h)).body).toMatchObject({ used: 1, limit: 1 });
  });

  it('o dia começa à meia-noite de Brasília', () => {
    const now = new Date('2026-12-07T05:30:00Z'); // 02:30 em Brasília
    expect(startOfDay(now, 'America/Sao_Paulo').toISOString()).toBe('2026-12-07T03:00:00.000Z');
    expect(nextReset(now, 'America/Sao_Paulo').toISOString()).toBe('2026-12-08T03:00:00.000Z');
    expect(startOfDay(new Date('2026-12-07T02:59:59Z'), 'America/Sao_Paulo').toISOString()).toBe('2026-12-06T03:00:00.000Z');
  });
});
