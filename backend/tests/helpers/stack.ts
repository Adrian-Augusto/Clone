import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../../src/app';
import { createDefaultRegistry } from '../../src/platforms';
import { AnalysisService } from '../../src/services/analysisService';
import { AuthService } from '../../src/services/authService';
import { BillingService, type FetchFn } from '../../src/services/billingService';
import { CleanupService } from '../../src/services/cleanupService';
import { JobService } from '../../src/services/jobService';
import { MediaProcessor } from '../../src/services/mediaProcessor';
import { SystemMonitor } from '../../src/services/systemMonitor';
import { YtdlpClient } from '../../src/services/ytdlp';
import { LocalStorage } from '../../src/storage/local';
import { JobRunner } from '../../src/workers/jobRunner';
import { writeFakeYtdlp } from './fakeYtdlp';
import { makeFixtures, tmpDir } from './media';
import { MemoryRepo } from './memoryRepo';

export const SECRET = 'test-secret-test-secret-test-secret-123456';
export const DEVICE = 'device-aaaaaaaaaaaaaaaa';
export const OTHER_DEVICE = 'device-bbbbbbbbbbbbbbbb';
export const tt = (user: string, id = '1234567890123') => `https://www.tiktok.com/@${user}/video/${id}`;

let shared: { dir: string; fake: string } | undefined;
function sharedTools() {
  if (!shared) {
    const dir = tmpDir('vd-shared-');
    shared = { dir, fake: writeFakeYtdlp(dir, makeFixtures(dir)) };
  }
  return shared;
}

export interface StackOpts {
  maxConcurrent?: number;
  jobTimeoutMs?: number;
  maxFileSizeBytes?: number;
  maxDurationSeconds?: number;
  maxQueuedPerDevice?: number;
  fileTtlMs?: number;
  rateLimit?: { max: number; analyze: number; download: number };
  hasDiskSpace?: () => Promise<boolean>;
  quota?: { freeDailyLimit: number; deviceDailyLimit: number; timeZone: string };
  baseUrl?: string;
  allowAnonymous?: boolean;
  webDir?: string;
  mpToken?: string;
  mpSecret?: string;
  mpFetch?: FetchFn;
  followRedirects?: ConstructorParameters<typeof AnalysisService>[0]['followRedirects'];
}

/** Pilha completa com as peças reais; só o repositório é em memória e o yt-dlp é um executável de teste. */
export async function createStack(o: StackOpts = {}) {
  const root = tmpDir('vd-stack-');
  const repo = new MemoryRepo();
  const local = new LocalStorage(path.join(root, 'storage'));
  await local.init();
  const registry = createDefaultRegistry();
  const maxFileSizeBytes = o.maxFileSizeBytes ?? 50_000_000;
  const maxDurationSeconds = o.maxDurationSeconds ?? 600;
  const ytdlp = new YtdlpClient({
    binary: sharedTools().fake,
    analyzeTimeoutMs: 5000,
    downloadTimeoutMs: o.jobTimeoutMs ?? 20_000,
    maxFileSizeBytes,
    maxDurationSeconds,
  });
  const media = new MediaProcessor({ ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', maxFileSizeBytes, maxDurationSeconds, timeoutMs: 30_000 });
  const monitor = new SystemMonitor(local, repo, 1);
  const analysis = new AnalysisService({
    repo, registry, extractor: ytdlp, analysisTtlMs: 600_000, maxParallel: 4,
    ...(o.followRedirects ? { followRedirects: o.followRedirects } : {}),
  });
  const jobs = new JobService({
    repo, storage: local, secret: SECRET, publicBaseUrl: 'http://localhost:3000',
    fileTtlMs: o.fileTtlMs ?? 3_600_000, maxFileSizeBytes,
    maxQueuedPerDevice: o.maxQueuedPerDevice ?? 3, maxQueueSize: 100,
    hasDiskSpace: o.hasDiskSpace ?? (async () => true),
    ...(o.quota ? { quota: o.quota } : {}),
  });
  const auth = new AuthService({ repo, sessionTtlMs: 3600_000 * 24 });
  const billing = new BillingService(
    repo,
    { accessToken: o.mpToken ?? '', webhookSecret: o.mpSecret ?? '', priceBrl: 5.9, graceDays: 3, publicBaseUrl: o.baseUrl ?? 'https://inovis.test' },
    o.mpFetch,
  );
  const runner = new JobRunner({
    repo, storage: local, ytdlp, media, registry, workerId: 'test-worker',
    maxConcurrent: o.maxConcurrent ?? 2, jobTimeoutMs: o.jobTimeoutMs ?? 20_000, fileTtlMs: o.fileTtlMs ?? 3_600_000,
    pollMs: 20, heartbeatMs: 200,
  });
  const cleanup = new CleanupService({ repo, storage: local, staleAfterMs: 60_000, orphanAgeMs: 1000 });
  const rl = o.rateLimit ?? { max: 1000, analyze: 1000, download: 1000 };
  const app = createApp({
    env: {
      TRUST_PROXY: 0, CORS_ORIGINS: '', FILE_URL_SECRET: SECRET, METRICS_TOKEN: 'metrics-token',
      RATE_LIMIT_WINDOW_SECONDS: 60, RATE_LIMIT_MAX: rl.max, RATE_LIMIT_ANALYZE_MAX: rl.analyze, RATE_LIMIT_DOWNLOAD_MAX: rl.download,
      PUBLIC_BASE_URL: o.baseUrl ?? 'https://inovis.test', SESSION_TTL_DAYS: 1, ALLOW_ANONYMOUS: o.allowAnonymous ?? true, WEB_DIR: o.webDir ?? '',
    },
    repo, storage: local, analysis, jobs, monitor, auth, billing,
  });
  const dispose = async () => {
    await runner.stop(100).catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  };
  return { root, repo, local, registry, ytdlp, media, analysis, jobs, runner, cleanup, app, monitor, auth, billing, dispose, storageRoot: path.join(root, 'storage') };
}
