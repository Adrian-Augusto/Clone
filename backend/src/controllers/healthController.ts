import type { Request, Response } from 'express';
import type { Repository } from '../services/repository';
import type { SystemMonitor } from '../services/systemMonitor';
import { logger } from '../utils/logger';

export class HealthController {
  constructor(
    private readonly repo: Repository,
    private readonly monitor: SystemMonitor,
    private readonly metricsToken: string,
  ) {}

  live = (_req: Request, res: Response): void => {
    res.json({ status: 'ok' });
  };

  ready = async (_req: Request, res: Response): Promise<void> => {
    try {
      await this.repo.ping();
      const disk = await this.monitor.hasDiskSpace();
      if (!disk) {
        res.status(503).json({ status: 'degraded', reason: 'disk' });
        return;
      }
      res.json({ status: 'ready' });
    } catch (err) {
      logger.error({ err }, 'health/ready falhou');
      res.status(503).json({ status: 'unavailable' });
    }
  };

  metrics = async (req: Request, res: Response): Promise<void> => {
    if (!this.metricsToken || req.header('x-metrics-token') !== this.metricsToken) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Recurso não encontrado.' } });
      return;
    }
    res.json(await this.monitor.snapshot());
  };
}
