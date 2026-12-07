import type { StorageProvider } from '../storage';
import { logger } from '../utils/logger';
import type { Repository } from './repository';

export interface CleanupDeps {
  repo: Repository;
  storage: StorageProvider;
  /** Quanto tempo sem heartbeat até considerar um job "processing" travado. */
  staleAfterMs: number;
  /** Idade mínima de uma pasta órfã no disco para ser removida. */
  orphanAgeMs: number;
  /** Quanto tempo manter a linha de um job expirado no banco. */
  keepExpiredRowsMs?: number;
}

export class CleanupService {
  private timer?: NodeJS.Timeout;
  constructor(private readonly d: CleanupDeps) {}

  start(intervalMs: number): void {
    this.timer = setInterval(() => void this.runOnce().catch((err) => logger.error({ err }, 'falha na limpeza')), intervalMs);
    this.timer.unref();
    void this.runOnce().catch((err) => logger.error({ err }, 'falha na limpeza'));
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(now = new Date()): Promise<{ expired: number; stale: number; orphans: number }> {
    const { repo, storage } = this.d;
    const stale = await repo.failStale(new Date(now.getTime() - this.d.staleAfterMs), new Date(now.getTime() + 10 * 60_000));

    let expired = 0;
    for (;;) {
      const batch = await repo.listExpiredJobs(now, 100);
      if (batch.length === 0) break;
      for (const job of batch) {
        for (const key of [job.fileKey, job.thumbnailKey]) {
          if (key) await storage.delete(key).catch((err) => logger.warn({ err, key }, 'falha ao apagar arquivo expirado'));
        }
        await storage.removeWorkDir(job.id).catch(() => undefined);
        await repo.markExpired(job.id);
        expired++;
      }
      if (batch.length < 100) break;
    }

    await repo.purgeJobsFinishedBefore(new Date(now.getTime() - (this.d.keepExpiredRowsMs ?? 7 * 24 * 3600_000)));
    await repo.deleteExpiredAnalyses(now);
    await repo.deleteExpiredSessions(now);

    const known = await repo.knownJobIds();
    const orphans = await storage.sweepOrphans(this.d.orphanAgeMs, (id) => known.has(id));

    if (expired || stale || orphans) logger.info({ expired, stale, orphans }, 'limpeza executada');
    return { expired, stale, orphans };
  }
}
