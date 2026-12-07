import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { FetchFn } from '../src/services/billingService';
import { createStack } from './helpers/stack';

const stacks: Array<{ dispose: () => Promise<void> }> = [];
afterEach(async () => { await Promise.all(stacks.splice(0).map((s) => s.dispose())); });

const ORIGIN = 'https://inovis.test';
const PW = 'uma-senha-bem-longa-123';
const SECRET = 'segredo-do-webhook';

interface Call { method: string; url: string; body?: Record<string, any>; auth?: string }

/** Mercado Pago de mentira SÓ para teste: registra as chamadas e devolve o que o teste mandar. */
function fakeMp(state: { status: string; next?: string; extRef?: () => string }) {
  const calls: Call[] = [];
  const fn: FetchFn = async (url, init) => {
    const call: Call = { method: init.method, url, ...(init.body ? { body: JSON.parse(init.body) } : {}), ...(init.headers.authorization ? { auth: init.headers.authorization } : {}) };
    calls.push(call);
    if (init.method === 'POST' && url.endsWith('/preapproval')) {
      return { ok: true, status: 201, json: async () => ({ id: 'pre123abc', init_point: 'https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=pre123abc' }) };
    }
    if (init.method === 'PUT') {
      state.status = 'cancelled';
      return { ok: true, status: 200, json: async () => ({ id: 'pre123abc', status: 'cancelled' }) };
    }
    if (url.includes('/authorized_payments/')) return { ok: true, status: 200, json: async () => ({ preapproval_id: 'pre123abc' }) };
    return { ok: true, status: 200, json: async () => ({ id: 'pre123abc', status: state.status, external_reference: state.extRef?.(), ...(state.next ? { next_payment_date: state.next } : {}) }) };
  };
  return { fn, calls };
}

async function setup(opts: { token?: string; secret?: string; state?: { status: string; next?: string; extRef?: () => string } } = {}) {
  const state = opts.state ?? { status: 'pending' };
  const mp = fakeMp(state);
  const s = await createStack({ mpToken: opts.token ?? 'TEST-token', mpSecret: opts.secret ?? '', mpFetch: mp.fn, quota: { freeDailyLimit: 3, deviceDailyLimit: 3, timeZone: 'America/Sao_Paulo' } });
  stacks.push(s);
  const reg = await request(s.app).post('/api/v1/auth/register').set('Origin', ORIGIN).send({ email: 'ana@exemplo.com', password: PW });
  const cookie = ((reg.headers['set-cookie'] as unknown as string[])[0] as string).split(';')[0] as string;
  const userId = [...s.repo.users.keys()][0] as string;
  return { s, mp, cookie, userId, state };
}
const authed = (s: Awaited<ReturnType<typeof setup>>['s'], path: string, cookie: string) =>
  request(s.app).post(path).set('Origin', ORIGIN).set('Cookie', cookie);

describe('assinatura (Mercado Pago)', () => {
  it('sem chave configurada, assinar fica indisponível e o status avisa', async () => {
    const { s, cookie } = await setup({ token: '' });
    expect((await request(s.app).get('/api/v1/billing/status')).body).toEqual({ enabled: false });
    const r = await authed(s, '/api/v1/billing/subscribe', cookie);
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('PAYMENTS_UNAVAILABLE');
  });

  it('exige login para assinar', async () => {
    const { s } = await setup();
    expect((await request(s.app).post('/api/v1/billing/subscribe').set('Origin', ORIGIN)).status).toBe(401);
  });

  it('cria assinatura mensal de R$ 5,90 ligada à conta e devolve só o link do Mercado Pago', async () => {
    const { s, mp, cookie, userId } = await setup();
    const r = await authed(s, '/api/v1/billing/subscribe', cookie);
    expect(r.status).toBe(200);
    expect(r.body.url).toMatch(/^https:\/\/www\.mercadopago\.com\.br\/subscriptions\/checkout\?preapproval_id=/);
    const call = mp.calls.find((c) => c.method === 'POST')!;
    expect(call.url).toBe('https://api.mercadopago.com/preapproval');
    expect(call.auth).toBe('Bearer TEST-token');
    expect(call.body).toMatchObject({
      external_reference: userId,
      payer_email: 'ana@exemplo.com',
      status: 'pending',
      back_url: 'https://inovis.test/?assinatura=retorno',
      auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: 5.9, currency_id: 'BRL' },
    });
    expect(s.repo.users.get(userId)!.mpPreapprovalId).toBe('pre123abc');
    expect(JSON.stringify(r.body)).not.toContain('TEST-token');
  });

  it('recusa link de pagamento que não seja https', async () => {
    const { s, cookie } = await setup();
    (s.billing as any).doFetch = async () => ({ ok: true, status: 201, json: async () => ({ id: 'x1234', init_point: 'http://evil.test/pay' }) });
    expect((await authed(s, '/api/v1/billing/subscribe', cookie)).status).toBe(503);
  });

  it('só vira Pro depois que o Mercado Pago confirma (status authorized)', async () => {
    const next = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const { s, cookie, userId, state } = await setup();
    await authed(s, '/api/v1/billing/subscribe', cookie);
    let r = await authed(s, '/api/v1/billing/refresh', cookie);
    expect(r.body.user.plan).toBe('free');
    state.status = 'authorized';
    state.next = next;
    r = await authed(s, '/api/v1/billing/refresh', cookie);
    expect(r.body.user.plan).toBe('pro');
    const until = s.repo.users.get(userId)!.proUntil!.getTime();
    expect(until).toBeGreaterThan(Date.parse(next));
    expect(until).toBeLessThanOrEqual(Date.parse(next) + 3 * 86_400_000 + 1000);
    expect((await request(s.app).get('/api/v1/auth/me').set('Cookie', cookie)).body.usage.limit).toBeNull();
  });

  it('cancelar mantém o Pro até o fim do período pago; depois volta ao grátis', async () => {
    const { s, cookie, userId, state } = await setup();
    await authed(s, '/api/v1/billing/subscribe', cookie);
    state.status = 'authorized';
    state.next = new Date(Date.now() + 10 * 86_400_000).toISOString();
    await authed(s, '/api/v1/billing/refresh', cookie);
    const c = await authed(s, '/api/v1/billing/cancel', cookie);
    expect(c.body.user.plan).toBe('pro');
    expect(s.repo.users.get(userId)!.mpStatus).toBe('cancelled');
    s.repo.users.get(userId)!.proUntil = new Date(Date.now() - 1000);
    const me = await request(s.app).get('/api/v1/auth/me').set('Cookie', cookie);
    expect(me.body.user.plan).toBe('free');
  });

  it('não aceita assinatura que pertence a outra conta', async () => {
    const { s, cookie, state } = await setup();
    await authed(s, '/api/v1/billing/subscribe', cookie);
    state.status = 'authorized';
    state.extRef = () => 'outra-conta';
    const r = await authed(s, '/api/v1/billing/refresh', cookie);
    expect(r.status).toBe(503);
    expect((await request(s.app).get('/api/v1/auth/me').set('Cookie', cookie)).body.user.plan).toBe('free');
  });
});

describe('webhook do Mercado Pago', () => {
  const sign = (dataId: string, reqId: string, ts: string, secret = SECRET) =>
    `ts=${ts},v1=${crypto.createHmac('sha256', secret).update(`id:${dataId.toLowerCase()};request-id:${reqId};ts:${ts};`).digest('hex')}`;

  it('com segredo configurado, assinatura inválida ou ausente é recusada', async () => {
    const { s, mp } = await setup({ secret: SECRET, state: { status: 'authorized' } });
    const body = { type: 'subscription_preapproval', data: { id: 'pre123abc' } };
    const bad = await request(s.app).post('/api/v1/billing/webhook?data.id=pre123abc').set('x-request-id', 'r1').set('x-signature', 'ts=1,v1=00').send(body);
    expect(bad.status).toBe(403);
    expect((await request(s.app).post('/api/v1/billing/webhook?data.id=pre123abc').send(body)).status).toBe(403);
    const wrongKey = await request(s.app).post('/api/v1/billing/webhook?data.id=pre123abc').set('x-request-id', 'r1').set('x-signature', sign('pre123abc', 'r1', '1700000000', 'outro-segredo')).send(body);
    expect(wrongKey.status).toBe(403);
    expect(mp.calls.length).toBe(0);
  });

  it('assinatura válida: confirma na API do Mercado Pago e libera o Pro', async () => {
    const { s, cookie, state, userId } = await setup({ secret: SECRET });
    await authed(s, '/api/v1/billing/subscribe', cookie);
    state.status = 'authorized';
    state.next = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const r = await request(s.app)
      .post('/api/v1/billing/webhook?data.id=pre123abc&type=subscription_preapproval')
      .set('x-request-id', 'req-9')
      .set('x-signature', sign('pre123abc', 'req-9', '1700000000'))
      .send({ type: 'subscription_preapproval', data: { id: 'pre123abc' } });
    expect(r.status).toBe(200);
    expect(s.repo.users.get(userId)!.plan).toBe('pro');
  });

  it('o corpo do webhook sozinho não libera nada: vale o que a API do Mercado Pago diz', async () => {
    const { s, cookie, state, userId } = await setup();
    await authed(s, '/api/v1/billing/subscribe', cookie);
    state.status = 'pending'; // o MP diz que ainda não pagou
    const r = await request(s.app).post('/api/v1/billing/webhook').send({ type: 'subscription_preapproval', data: { id: 'pre123abc' }, status: 'authorized', plan: 'pro' });
    expect(r.status).toBe(200);
    expect(s.repo.users.get(userId)!.plan).toBe('free');
  });

  it('pagamento recorrente: resolve a assinatura pelo pagamento e atualiza o prazo', async () => {
    const { s, cookie, state, userId } = await setup();
    await authed(s, '/api/v1/billing/subscribe', cookie);
    state.status = 'authorized';
    const r = await request(s.app).post('/api/v1/billing/webhook').send({ type: 'subscription_authorized_payment', data: { id: '987654' } });
    expect(r.status).toBe(200);
    expect(s.repo.users.get(userId)!.plan).toBe('pro');
  });

  it('ignora tipos desconhecidos e ids malformados', async () => {
    const { s, mp } = await setup();
    expect((await request(s.app).post('/api/v1/billing/webhook').send({ type: 'payment', data: { id: '123456' } })).status).toBe(200);
    expect((await request(s.app).post('/api/v1/billing/webhook').send({ type: 'subscription_preapproval', data: { id: '../../x' } })).status).toBe(200);
    expect(mp.calls.length).toBe(0);
  });
});
