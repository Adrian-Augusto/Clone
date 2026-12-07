import type { Request, Response } from 'express';
import { toPublicUser } from '../services/authService';
import type { BillingService } from '../services/billingService';
import { Errors } from '../utils/errors';

export class BillingController {
  constructor(private readonly billing: BillingService) {}

  status = (_req: Request, res: Response): void => {
    res.json({ enabled: this.billing.enabled });
  };

  subscribe = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw Errors.authRequired();
    res.json(await this.billing.subscribe(req.user));
  };

  refresh = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw Errors.authRequired();
    res.json({ user: toPublicUser(await this.billing.sync(req.user)) });
  };

  cancel = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw Errors.authRequired();
    res.json({ user: toPublicUser(await this.billing.cancel(req.user)) });
  };

  /** Chamado pelo Mercado Pago (sem cookie). A assinatura é validada e o estado é reconsultado na API. */
  webhook = async (req: Request, res: Response): Promise<void> => {
    const body = (req.body ?? {}) as { type?: string; topic?: string; data?: { id?: string | number } };
    const q = req.query as Record<string, unknown>;
    const queryId = typeof q['data.id'] === 'string' ? (q['data.id'] as string) : undefined;
    const dataId = queryId ?? (body.data?.id !== undefined ? String(body.data.id) : undefined);
    const type = body.type ?? (typeof q.type === 'string' ? q.type : undefined) ?? body.topic;
    const ok = this.billing.verifySignature({
      ...(req.header('x-signature') ? { xSignature: req.header('x-signature') as string } : {}),
      ...(req.header('x-request-id') ? { xRequestId: req.header('x-request-id') as string } : {}),
      ...(queryId ? { dataId: queryId } : dataId ? { dataId } : {}),
    });
    if (!ok) throw Errors.forbidden();
    await this.billing.handleNotification(type, dataId);
    res.status(200).json({ ok: true });
  };
}
