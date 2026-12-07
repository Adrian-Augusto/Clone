import crypto from 'node:crypto';
import { Errors } from '../utils/errors';
import { logger } from '../utils/logger';
import type { Repository, UserRecord } from './repository';

const MP_API = 'https://api.mercadopago.com';

export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface BillingConfig {
  accessToken: string;
  webhookSecret: string;
  priceBrl: number;
  graceDays: number;
  publicBaseUrl: string;
}

interface Preapproval {
  id?: string;
  status?: string;
  external_reference?: string;
  init_point?: string;
  next_payment_date?: string;
}

const DAY = 24 * 3600_000;

/** Assinatura mensal via Mercado Pago (preapproval). Só confia no que a API do Mercado Pago responde. */
export class BillingService {
  constructor(
    private readonly repo: Repository,
    private readonly cfg: BillingConfig,
    private readonly doFetch: FetchFn = (url, init) => fetch(url, init) as ReturnType<FetchFn>,
  ) {}

  get enabled(): boolean {
    return this.cfg.accessToken.length > 0;
  }

  private async mp(method: string, path: string, body?: unknown): Promise<Preapproval> {
    if (!this.enabled) throw Errors.paymentsUnavailable('MP_ACCESS_TOKEN ausente');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    try {
      const res = await this.doFetch(`${MP_API}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.cfg.accessToken}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw Errors.paymentsUnavailable(`Mercado Pago respondeu ${res.status} em ${method} ${path}`);
      return (await res.json()) as Preapproval;
    } catch (err) {
      if (err instanceof Error && err.name === 'AppError') throw err;
      throw Errors.paymentsUnavailable(`falha ao falar com o Mercado Pago: ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Cria a assinatura e devolve o endereço de pagamento do Mercado Pago. */
  async subscribe(user: UserRecord): Promise<{ url: string }> {
    const pre = await this.mp('POST', '/preapproval', {
      reason: 'Inovis Pro - assinatura mensal',
      external_reference: user.id,
      payer_email: user.email,
      back_url: `${this.cfg.publicBaseUrl.replace(/\/$/, '')}/?assinatura=retorno`,
      status: 'pending',
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: this.cfg.priceBrl,
        currency_id: 'BRL',
      },
    });
    if (!pre.id || !pre.init_point || !/^https:\/\//.test(pre.init_point)) {
      throw Errors.paymentsUnavailable('resposta sem init_point');
    }
    await this.repo.setUserPreapproval(user.id, pre.id);
    return { url: pre.init_point };
  }

  /** Consulta o Mercado Pago e ajusta o plano da conta. Idempotente. */
  async sync(user: UserRecord): Promise<UserRecord> {
    if (!user.mpPreapprovalId) return user;
    const pre = await this.mp('GET', `/preapproval/${encodeURIComponent(user.mpPreapprovalId)}`);
    if (pre.id !== user.mpPreapprovalId || (pre.external_reference && pre.external_reference !== user.id)) {
      throw Errors.paymentsUnavailable('assinatura não pertence a esta conta');
    }
    const now = Date.now();
    const next = pre.next_payment_date ? Date.parse(pre.next_payment_date) : NaN;
    let plan: 'free' | 'pro' = 'free';
    let proUntil = user.proUntil;
    if (pre.status === 'authorized') {
      plan = 'pro';
      const base = Number.isFinite(next) && next > now ? next : now + 31 * DAY;
      proUntil = new Date(base + this.cfg.graceDays * DAY);
    } else if (user.proUntil && user.proUntil.getTime() > now) {
      // Cancelada/pausada: mantém o que já foi pago até o fim do período.
      plan = 'pro';
    }
    await this.repo.setUserBilling(user.id, { plan, ...(proUntil ? { proUntil } : {}), mpStatus: pre.status ?? 'unknown' });
    return (await this.repo.getUserById(user.id)) ?? user;
  }

  async cancel(user: UserRecord): Promise<UserRecord> {
    if (!user.mpPreapprovalId) return user;
    await this.mp('PUT', `/preapproval/${encodeURIComponent(user.mpPreapprovalId)}`, { status: 'cancelled' });
    return this.sync(user);
  }

  /** Valida o cabeçalho x-signature do Mercado Pago (HMAC-SHA256 do manifesto). */
  verifySignature(input: { xSignature?: string; xRequestId?: string; dataId?: string }): boolean {
    if (!this.cfg.webhookSecret) return true; // sem segredo: a confirmação vem da consulta à API (sync)
    const { xSignature, xRequestId, dataId } = input;
    if (!xSignature) return false;
    let ts = '';
    let v1 = '';
    for (const part of xSignature.split(',')) {
      const [k, v] = part.split('=').map((s) => s.trim());
      if (k === 'ts' && v) ts = v;
      if (k === 'v1' && v) v1 = v;
    }
    if (!ts || !v1) return false;
    let manifest = '';
    if (dataId) manifest += `id:${dataId.toLowerCase()};`;
    if (xRequestId) manifest += `request-id:${xRequestId};`;
    manifest += `ts:${ts};`;
    const expected = crypto.createHmac('sha256', this.cfg.webhookSecret).update(manifest).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(v1);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  /** Processa uma notificação já autenticada. Só age em eventos de assinatura que conhecemos. */
  async handleNotification(type: string | undefined, dataId: string | undefined): Promise<void> {
    if (!dataId || !/^[A-Za-z0-9_-]{4,64}$/.test(dataId)) return;
    if (type === 'subscription_preapproval') {
      const user = await this.repo.getUserByPreapproval(dataId);
      if (user) await this.sync(user);
      else logger.info({ type }, 'notificação de assinatura sem conta correspondente');
      return;
    }
    if (type === 'subscription_authorized_payment') {
      const pay = (await this.mp('GET', `/authorized_payments/${encodeURIComponent(dataId)}`)) as Preapproval & { preapproval_id?: string };
      if (pay.preapproval_id) {
        const user = await this.repo.getUserByPreapproval(String(pay.preapproval_id));
        if (user) await this.sync(user);
      }
    }
  }
}
