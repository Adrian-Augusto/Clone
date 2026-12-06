import os from 'node:os';
import crypto from 'node:crypto';
import { getEnv } from '../config/env';
import { buildContainer } from '../container';
import { logger } from '../utils/logger';
import { JobRunner } from './jobRunner';

async function main(): Promise<void> {
  const env = getEnv();
  const c = await buildContainer(env);
  const workerId = `${os.hostname()}-${crypto.randomUUID().slice(0, 8)}`;

  const runner = new JobRunner({
    repo: c.repo,
    storage: c.storage,
    ytdlp: c.ytdlp,
    media: c.media,
    registry: c.registry,
    workerId,
    maxConcurrent: env.MAX_CONCURRENT_JOBS,
    jobTimeoutMs: env.JOB_TIMEOUT_SECONDS * 1000,
    fileTtlMs: env.FILE_TTL_MINUTES * 60_000,
  });
  runner.start();
  c.cleanup.start(env.CLEANUP_INTERVAL_SECONDS * 1000);

  // Monitoramento periódico de CPU/RAM/disco/fila nos logs.
  const stats = setInterval(() => {
    c.monitor
      .snapshot()
      .then((s) => logger.info({ ...s, running: runner.running }, 'recursos'))
      .catch((err) => logger.warn({ err }, 'falha ao coletar recursos'));
  }, 60_000);
  stats.unref();

  try {
    const v = await c.ytdlp.version();
    logger.info({ workerId, ytdlp: v, concurrency: env.MAX_CONCURRENT_JOBS }, 'worker iniciado');
  } catch (err) {
    logger.error({ err }, 'yt-dlp indisponível: os downloads vão falhar até ser instalado');
  }

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'encerrando worker');
    c.cleanup.stop();
    clearInterval(stats);
    await runner.stop(20_000);
    await c.repo.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'falha ao iniciar o worker');
  process.exit(1);
});
