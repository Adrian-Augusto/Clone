import os from 'node:os';
import type { LocalStorage } from '../storage/local';
import type { Repository } from './repository';

export interface SystemSnapshot {
  cpu: { cores: number; load1: number; load5: number; load15: number };
  memory: { totalMb: number; freeMb: number; processRssMb: number };
  disk: { freeMb: number | null };
  queue: { queued: number };
  uptimeSeconds: number;
}

export class SystemMonitor {
  constructor(
    private readonly local: LocalStorage,
    private readonly repo: Repository,
    private readonly minFreeDiskMb: number,
  ) {}

  async snapshot(): Promise<SystemSnapshot> {
    const [l1 = 0, l5 = 0, l15 = 0] = os.loadavg();
    const free = await this.local.freeBytes();
    return {
      cpu: { cores: os.cpus().length, load1: l1, load5: l5, load15: l15 },
      memory: {
        totalMb: Math.round(os.totalmem() / 1048576),
        freeMb: Math.round(os.freemem() / 1048576),
        processRssMb: Math.round(process.memoryUsage().rss / 1048576),
      },
      disk: { freeMb: free === undefined ? null : Math.round(free / 1048576) },
      queue: { queued: await this.repo.countQueued() },
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  /** false quando o disco está quase cheio: novos downloads são recusados. */
  async hasDiskSpace(): Promise<boolean> {
    const free = await this.local.freeBytes();
    return free === undefined || free / 1048576 >= this.minFreeDiskMb;
  }
}
