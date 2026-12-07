import crypto from 'node:crypto';
import type { StorageProvider } from '../storage';
import { Errors, friendlyMessage, type ErrorCode } from '../utils/errors';
import { logger } from '../utils/logger';
import { nextReset, startOfDay } from '../utils/quota';
import { signFileUrl } from '../utils/signing';
import { isPro } from './authService';
import type { JobRecord, Repository } from './repository';

export interface JobView {
  id: string;
  analysisId: string;
  status: JobRecord['status'];
  stage?: string;
  progress: number;
  platform: string;
  format: string;
  quality: string;
  title?: string;
  deduplicated?: boolean;
  error?: { code: string; message: string };
  file?: {
    name: string;
    sizeBytes?: number;
    durationSeconds?: number;
    width?: number;
    height?: number;
    codec?: string;
    downloadUrl: string;
    thumbnailUrl?: string;
    urlExpiresAt: string;
    expiresAt?: string;
  };
  createdAt: string;
  finishedAt?: string;
}

export interface JobServiceDeps {
  repo: Repository;
  storage: StorageProvider;
  secret: string;
  publicBaseUrl: string;
  fileTtlMs: number;
  maxFileSizeBytes: number;
  maxQueuedPerDevice: number;
  maxQueueSize: number;
  hasDiskSpace: () => Promise<boolean>;
  /** Cota diária. Sem esta configuração não há limite (usado só em testes). */
  quota?: { freeDailyLimit: number; deviceDailyLimit: number; timeZone: string };
}

export interface QuotaView {
  used: number;
  /** null = ilimitado (plano Pro). */
  limit: number | null;
  resetsAt: string;
}

const SIGNED_URL_TTL_SECONDS = 15 * 60;
const FAILED_RETENTION_MS = 10 * 60_000;

export class JobService {
  constructor(private readonly d: JobServiceDeps) {}

  toView(job: JobRecord, titleFallback?: string): JobView {
    const view: JobView = {
      id: job.id,
      analysisId: job.analysisId,
      status: job.status,
      progress: job.progress,
      platform: job.platform,
      format: job.format,
      quality: job.quality,
      createdAt: job.createdAt.toISOString(),
    };
    if (job.stage) view.stage = job.stage;
    const title = job.title ?? titleFallback;
    if (title) view.title = title;
    if (job.finishedAt) view.finishedAt = job.finishedAt.toISOString();
    if (job.status === 'failed' && job.errorCode) {
      view.error = { code: job.errorCode, message: friendlyMessage(job.errorCode as ErrorCode) };
    }
    if (job.status === 'canceled') view.error = { code: 'JOB_CANCELED', message: friendlyMessage('JOB_CANCELED') };
    if (job.status === 'expired') view.error = { code: 'FILE_EXPIRED', message: friendlyMessage('FILE_EXPIRED') };
    if (job.status === 'completed' && job.fileKey && job.fileName) {
      const dl = signFileUrl({ secret: this.d.secret, baseUrl: this.d.publicBaseUrl, jobId: job.id, kind: 'file', ttlSeconds: SIGNED_URL_TTL_SECONDS });
      const file: NonNullable<JobView['file']> = {
        name: job.fileName,
        downloadUrl: dl.url,
        urlExpiresAt: dl.expiresAt.toISOString(),
      };
      if (job.fileSize !== undefined) file.sizeBytes = job.fileSize;
      if (job.durationSeconds !== undefined) file.durationSeconds = job.durationSeconds;
      if (job.width !== undefined) file.width = job.width;
      if (job.height !== undefined) file.height = job.height;
      if (job.videoCodec) file.codec = job.videoCodec;
      if (job.expiresAt) file.expiresAt = job.expiresAt.toISOString();
      if (job.thumbnailKey) {
        file.thumbnailUrl = signFileUrl({ secret: this.d.secret, baseUrl: this.d.publicBaseUrl, jobId: job.id, kind: 'thumb', ttlSeconds: SIGNED_URL_TTL_SECONDS }).url;
      }
      view.file = file;
    }
    return view;
  }

  private async limitFor(owner: string): Promise<number | null> {
    const q = this.d.quota;
    if (!q) return null;
    if (owner.startsWith('acct-')) {
      const user = await this.d.repo.getUserById(owner.slice('acct-'.length));
      return user && isPro(user) ? null : q.freeDailyLimit;
    }
    return q.deviceDailyLimit;
  }

  async quota(owner: string): Promise<QuotaView> {
    const tz = this.d.quota?.timeZone ?? 'UTC';
    const now = new Date();
    const used = await this.d.repo.countQuotaUsed(owner, startOfDay(now, tz));
    return { used, limit: await this.limitFor(owner), resetsAt: nextReset(now, tz).toISOString() };
  }

  async create(input: { analysisId: string; format: string; quality: string; deviceId: string }): Promise<JobView> {
    const { repo } = this.d;
    const analysis = await repo.getAnalysis(input.analysisId);
    if (!analysis || analysis.deviceId !== input.deviceId) throw Errors.analysisNotFound();
    if (analysis.expiresAt.getTime() < Date.now()) throw Errors.analysisExpired();
    if (!analysis.available) {
      const code = (analysis.reasonCode ?? 'CONTENT_UNAVAILABLE') as ErrorCode;
      throw code === 'CONTENT_PRIVATE' ? Errors.private() : code === 'LOGIN_REQUIRED' ? Errors.loginRequired() : Errors.unavailable();
    }
    if (!analysis.formats.includes(input.format)) throw Errors.invalidQuality();
    const quality = analysis.qualities.find((q) => q.id === input.quality);
    if (!quality) throw Errors.invalidQuality();
    if (quality.sizeBytes && quality.sizeBytes > this.d.maxFileSizeBytes) throw Errors.tooLarge(`estimado ${quality.sizeBytes}`);

    const limit = await this.limitFor(input.deviceId);
    const dayStart = startOfDay(new Date(), this.d.quota?.timeZone ?? 'UTC');
    if (limit !== null && (await repo.countQuotaUsed(input.deviceId, dayStart)) >= limit) throw Errors.dailyLimit();

    if (!(await this.d.hasDiskSpace())) throw Errors.busy('pouco espaço em disco');
    if ((await repo.countQueued()) >= this.d.maxQueueSize) throw Errors.busy('fila cheia');

    const dedupeKey = crypto
      .createHash('sha256')
      .update(`${input.deviceId}|${analysis.canonicalUrl}|${input.format}|${input.quality}`)
      .digest('hex');

    const { job, created } = await repo.insertJobOrGetExisting({
      id: crypto.randomUUID(),
      analysisId: analysis.id,
      deviceId: input.deviceId,
      platform: analysis.platform,
      canonicalUrl: analysis.canonicalUrl,
      format: input.format,
      quality: input.quality,
      dedupeKey,
      status: 'queued',
      progress: 0,
      cancelRequested: false,
      createdAt: new Date(),
    });

    if (created && (await repo.countActiveByDevice(input.deviceId)) > this.d.maxQueuedPerDevice) {
      await repo.markCanceled(job.id, new Date(Date.now() + FAILED_RETENTION_MS));
      throw Errors.tooManyJobs();
    }
    // Confere de novo após inserir: pedidos simultâneos não conseguem passar do limite.
    if (created && limit !== null && (await repo.countQuotaUsed(input.deviceId, dayStart)) > limit) {
      await repo.markCanceled(job.id, new Date(Date.now() + FAILED_RETENTION_MS));
      throw Errors.dailyLimit();
    }
    logger.info({ jobId: job.id, deduplicated: !created, platform: job.platform }, 'job criado');
    return { ...this.toView(job, analysis.info.title), ...(created ? {} : { deduplicated: true }) };
  }

  private async owned(id: string, deviceId: string): Promise<JobRecord> {
    const job = await this.d.repo.getJob(id);
    if (!job || job.deviceId !== deviceId) throw Errors.jobNotFound();
    return job;
  }

  async get(id: string, deviceId: string): Promise<JobView> {
    return this.toView(await this.owned(id, deviceId));
  }

  async list(deviceId: string, limit = 50): Promise<JobView[]> {
    const jobs = await this.d.repo.listJobsByDevice(deviceId, limit);
    return jobs.map((j) => this.toView(j));
  }

  /** Cancela se estiver em andamento; se já terminou, solicita exclusão imediata do arquivo. */
  async cancelOrDelete(id: string, deviceId: string): Promise<{ view: JobView; accepted: boolean }> {
    const job = await this.owned(id, deviceId);
    if (job.status === 'queued' || job.status === 'processing') {
      const updated = await this.d.repo.requestCancel(id, new Date(Date.now() + FAILED_RETENTION_MS));
      return { view: this.toView(updated ?? job), accepted: true };
    }
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'canceled') {
      await this.removeFiles(job);
      await this.d.repo.markExpired(id);
      const after = (await this.d.repo.getJob(id)) ?? job;
      return { view: this.toView(after), accepted: false };
    }
    return { view: this.toView(job), accepted: false };
  }

  async removeFiles(job: JobRecord): Promise<void> {
    for (const key of [job.fileKey, job.thumbnailKey]) {
      if (!key) continue;
      try {
        await this.d.storage.delete(key);
      } catch (err) {
        logger.warn({ err, key }, 'falha ao apagar objeto');
      }
    }
  }
}
