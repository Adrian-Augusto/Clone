import type { PlatformRegistry } from '../platforms';
import type { JobRecord, Repository } from '../services/repository';
import type { MediaProcessor } from '../services/mediaProcessor';
import type { YtdlpClient } from '../services/ytdlp';
import type { StorageProvider } from '../storage';
import { AppError, Errors, type ErrorCode } from '../utils/errors';
import { logger } from '../utils/logger';
import { sanitizeFileName } from '../utils/sanitize';

export interface JobRunnerDeps {
  repo: Repository;
  storage: StorageProvider;
  ytdlp: Pick<YtdlpClient, 'download'>;
  media: Pick<MediaProcessor, 'process'>;
  registry: PlatformRegistry;
  workerId: string;
  maxConcurrent: number;
  jobTimeoutMs: number;
  fileTtlMs: number;
  pollMs?: number;
  heartbeatMs?: number;
}

const FAILED_RETENTION_MS = 10 * 60_000;

interface Active {
  ctrl: AbortController;
  reason?: 'cancel' | 'timeout' | 'shutdown';
  done: Promise<void>;
}

export class JobRunner {
  private readonly active = new Map<string, Active>();
  private timer?: NodeJS.Timeout;
  private watcher?: NodeJS.Timeout;
  private stopping = false;
  private ticking = false;

  constructor(private readonly d: JobRunnerDeps) {}

  get running(): number {
    return this.active.size;
  }

  start(): void {
    const poll = this.d.pollMs ?? 1000;
    this.timer = setInterval(() => void this.tick(), poll);
    this.watcher = setInterval(() => void this.checkCancellations(), poll);
    void this.tick();
  }

  /** Para de pegar novas tarefas e aguarda (até `graceMs`) as em andamento; o resto é cancelado. */
  async stop(graceMs = 15_000): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    if (this.watcher) clearInterval(this.watcher);
    const all = Promise.allSettled([...this.active.values()].map((a) => a.done));
    const timeout = new Promise<void>((r) => setTimeout(r, graceMs).unref());
    await Promise.race([all, timeout]);
    for (const a of this.active.values()) {
      a.reason ??= 'shutdown';
      a.ctrl.abort();
    }
    await all;
  }

  /** Reivindica tarefas até o limite de concorrência. Exposto para testes. */
  async tick(): Promise<void> {
    if (this.stopping || this.ticking) return;
    this.ticking = true;
    try {
      while (!this.stopping && this.active.size < this.d.maxConcurrent) {
        const job = await this.d.repo.claimNext(this.d.workerId);
        if (!job) break;
        this.launch(job);
      }
    } catch (err) {
      logger.error({ err }, 'falha ao buscar tarefas');
    } finally {
      this.ticking = false;
    }
  }

  async checkCancellations(): Promise<void> {
    if (this.active.size === 0) return;
    try {
      const ids = await this.d.repo.cancelRequestedAmong([...this.active.keys()]);
      for (const id of ids) {
        const a = this.active.get(id);
        if (a && !a.ctrl.signal.aborted) {
          a.reason = 'cancel';
          a.ctrl.abort();
        }
      }
    } catch (err) {
      logger.warn({ err }, 'falha ao verificar cancelamentos');
    }
  }

  private launch(job: JobRecord): void {
    const ctrl = new AbortController();
    const entry: Active = { ctrl, done: Promise.resolve() };
    entry.done = this.run(job, entry).finally(() => {
      this.active.delete(job.id);
      void this.tick();
    });
    this.active.set(job.id, entry);
  }

  /** Executa a tarefa e sempre deixa o job num estado final consistente. */
  async run(job: JobRecord, entry: Active): Promise<void> {
    const { repo, storage } = this.d;
    const log = logger.child({ jobId: job.id, platform: job.platform });
    const timeout = setTimeout(() => {
      entry.reason ??= 'timeout';
      entry.ctrl.abort();
    }, this.d.jobTimeoutMs);
    const heartbeat = setInterval(() => {
      repo.updateProgress(job.id, 0, 'downloading').catch(() => undefined);
    }, this.d.heartbeatMs ?? 15_000);
    const storedKeys: string[] = [];
    let lastStage: 'downloading' | 'processing' | 'finalizing' = 'downloading';

    try {
      log.info('iniciando processamento');
      const analysis = await repo.getAnalysis(job.analysisId);
      const resolver = this.d.registry.byPlatform(job.platform);
      const workDir = await storage.workDir(job.id);

      const source = await this.d.ytdlp.download({
        url: job.canonicalUrl,
        quality: job.quality,
        outDir: workDir,
        resolver,
        signal: entry.ctrl.signal,
        onProgress: (p) => void repo.updateProgress(job.id, Math.floor(p * 0.7), 'downloading').catch(() => undefined),
      });

      lastStage = 'processing';
      await repo.updateProgress(job.id, 75, 'processing');
      const processed = await this.d.media.process(source, workDir, entry.ctrl.signal);

      lastStage = 'finalizing';
      await repo.updateProgress(job.id, 92, 'finalizing');
      const baseName = sanitizeFileName(analysis?.info.title ?? '', `${job.platform}-${analysis?.contentId ?? job.id.slice(0, 8)}`);
      const fileName = `${baseName}.mp4`;
      const fileKey = `${job.id}/video.mp4`;
      const stored = await storage.put(fileKey, processed.filePath, 'video/mp4');
      storedKeys.push(fileKey);
      let thumbnailKey: string | undefined;
      if (processed.thumbnailPath) {
        thumbnailKey = `${job.id}/thumb.jpg`;
        await storage.put(thumbnailKey, processed.thumbnailPath, 'image/jpeg');
        storedKeys.push(thumbnailKey);
      }
      if (entry.ctrl.signal.aborted) throw new AppError('JOB_CANCELED', 409);

      await repo.completeJob(job.id, {
        fileName,
        fileKey,
        fileSize: stored.sizeBytes,
        ...(thumbnailKey ? { thumbnailKey } : {}),
        durationSeconds: processed.probe.durationSeconds,
        width: processed.probe.video.width,
        height: processed.probe.video.height,
        videoCodec: processed.probe.video.codec,
        expiresAt: new Date(Date.now() + this.d.fileTtlMs),
      });

      // Se um cancelamento chegou durante a gravação, o UPDATE acima não surtiu efeito.
      const after = await repo.getJob(job.id);
      if (after && after.status !== 'completed') {
        await this.discard(storedKeys);
        await repo.markCanceled(job.id, new Date(Date.now() + FAILED_RETENTION_MS));
        log.info('cancelado após processamento; arquivos descartados');
        return;
      }
      log.info({ sizeBytes: stored.sizeBytes, action: processed.action }, 'job concluído');
    } catch (err) {
      await this.discard(storedKeys);
      const retention = new Date(Date.now() + FAILED_RETENTION_MS);
      if (entry.reason === 'cancel' || (err instanceof AppError && err.code === 'JOB_CANCELED' && entry.reason !== 'timeout')) {
        await repo.markCanceled(job.id, retention);
        log.info('job cancelado');
      } else if (entry.reason === 'timeout') {
        await repo.failJob(job.id, 'TIMEOUT', retention);
        log.warn({ stage: lastStage }, 'job excedeu o tempo limite');
      } else if (entry.reason === 'shutdown') {
        await repo.failJob(job.id, 'SERVER_BUSY', retention);
      } else {
        const code: ErrorCode = err instanceof AppError ? err.code : 'INTERNAL';
        // Detalhe técnico só no log; o usuário vê a mensagem amigável do código.
        log.warn({ err: err instanceof AppError ? { code: err.code, detail: err.detail } : err, stage: lastStage }, 'job falhou');
        await repo.failJob(job.id, code, retention);
      }
    } finally {
      clearTimeout(timeout);
      clearInterval(heartbeat);
      await storage.removeWorkDir(job.id).catch(() => undefined);
    }
  }

  private async discard(keys: string[]): Promise<void> {
    for (const k of keys) await this.d.storage.delete(k).catch(() => undefined);
  }
}

export { Errors };
