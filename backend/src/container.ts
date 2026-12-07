import type { Env } from './config/env';
import { createDefaultRegistry } from './platforms';
import { AnalysisService } from './services/analysisService';
import { AuthService } from './services/authService';
import { BillingService } from './services/billingService';
import { CleanupService } from './services/cleanupService';
import { JobService } from './services/jobService';
import { MediaProcessor } from './services/mediaProcessor';
import { PgRepository } from './services/pgRepository';
import { SystemMonitor } from './services/systemMonitor';
import { YtdlpClient } from './services/ytdlp';
import { createStorage } from './storage';

/** Monta todas as dependências a partir da configuração. Usado pela API e pelo worker. */
export async function buildContainer(env: Env) {
  const repo = PgRepository.fromUrl(env.DATABASE_URL);
  const { storage, local } = await createStorage(env);
  const registry = createDefaultRegistry();
  const maxFileSizeBytes = env.MAX_FILE_SIZE_MB * 1024 * 1024;

  const ytdlp = new YtdlpClient({
    binary: env.YTDLP_PATH,
    analyzeTimeoutMs: env.ANALYZE_TIMEOUT_SECONDS * 1000,
    downloadTimeoutMs: env.JOB_TIMEOUT_SECONDS * 1000,
    maxFileSizeBytes,
    maxDurationSeconds: env.MAX_DURATION_SECONDS,
  });
  const media = new MediaProcessor({
    ffmpeg: env.FFMPEG_PATH,
    ffprobe: env.FFPROBE_PATH,
    maxFileSizeBytes,
    maxDurationSeconds: env.MAX_DURATION_SECONDS,
    timeoutMs: env.JOB_TIMEOUT_SECONDS * 1000,
  });
  const monitor = new SystemMonitor(local, repo, env.MIN_FREE_DISK_MB);
  const analysis = new AnalysisService({
    repo,
    registry,
    extractor: ytdlp,
    analysisTtlMs: env.ANALYSIS_TTL_MINUTES * 60_000,
    maxParallel: env.MAX_PARALLEL_ANALYSES,
  });
  const jobs = new JobService({
    repo,
    storage,
    secret: env.FILE_URL_SECRET,
    publicBaseUrl: env.PUBLIC_BASE_URL,
    fileTtlMs: env.FILE_TTL_MINUTES * 60_000,
    maxFileSizeBytes,
    maxQueuedPerDevice: env.MAX_QUEUED_JOBS_PER_DEVICE,
    maxQueueSize: 200,
    hasDiskSpace: () => monitor.hasDiskSpace(),
    quota: { freeDailyLimit: env.FREE_DAILY_LIMIT, deviceDailyLimit: env.DEVICE_DAILY_LIMIT, timeZone: env.QUOTA_TIMEZONE },
  });
  const auth = new AuthService({ repo, sessionTtlMs: env.SESSION_TTL_DAYS * 24 * 3600_000 });
  const billing = new BillingService(repo, {
    accessToken: env.MP_ACCESS_TOKEN,
    webhookSecret: env.MP_WEBHOOK_SECRET,
    priceBrl: env.PRO_PRICE_BRL,
    graceDays: env.PRO_GRACE_DAYS,
    publicBaseUrl: env.PUBLIC_BASE_URL,
  });
  const cleanup = new CleanupService({
    repo,
    storage,
    staleAfterMs: (env.JOB_TIMEOUT_SECONDS + 60) * 1000,
    orphanAgeMs: Math.max(env.JOB_TIMEOUT_SECONDS * 2, 1800) * 1000,
  });
  return { repo, storage, local, registry, ytdlp, media, monitor, analysis, jobs, cleanup, auth, billing };
}
