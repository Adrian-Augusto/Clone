import crypto from 'node:crypto';
import type { PlatformRegistry } from '../platforms';
import type { ExtractedMedia } from '../platforms/types';
import { AppError, Errors, friendlyMessage } from '../utils/errors';
import { logger } from '../utils/logger';
import { Semaphore } from '../utils/semaphore';
import { parseSafeUrl, resolveRedirects } from '../utils/ssrf';
import type { AnalysisRecord, Repository } from './repository';

/** Códigos que significam "o conteúdo não pode ser baixado", e não "falha do servidor". */
const UNAVAILABLE_CODES = new Set(['CONTENT_UNAVAILABLE', 'CONTENT_PRIVATE', 'LOGIN_REQUIRED', 'DURATION_TOO_LONG']);

export interface Extractor {
  extract(url: string, resolver: ReturnType<PlatformRegistry['resolve']>, signal?: AbortSignal): Promise<ExtractedMedia>;
}

export interface AnalysisView {
  analysisId: string;
  platform: string;
  available: boolean;
  reason?: { code: string; message: string };
  video?: AnalysisRecord['info'];
  qualities: AnalysisRecord['qualities'];
  formats: string[];
  expiresAt: string;
}

export function toAnalysisView(a: AnalysisRecord): AnalysisView {
  return {
    analysisId: a.id,
    platform: a.platform,
    available: a.available,
    ...(a.reasonCode ? { reason: { code: a.reasonCode, message: friendlyMessage(a.reasonCode as never) } } : {}),
    ...(a.available ? { video: a.info } : {}),
    qualities: a.available ? a.qualities : [],
    formats: a.available ? a.formats : [],
    expiresAt: a.expiresAt.toISOString(),
  };
}

export interface AnalysisServiceDeps {
  repo: Repository;
  registry: PlatformRegistry;
  extractor: Extractor;
  analysisTtlMs: number;
  maxParallel: number;
  /** Permite injetar o resolvedor de redirecionamentos (testes). */
  followRedirects?: typeof resolveRedirects;
  cacheMs?: number;
}

export class AnalysisService {
  private readonly gate: Semaphore;
  private readonly follow: typeof resolveRedirects;

  constructor(private readonly d: AnalysisServiceDeps) {
    this.gate = new Semaphore(d.maxParallel);
    this.follow = d.followRedirects ?? resolveRedirects;
  }

  async analyze(rawUrl: string, deviceId: string): Promise<AnalysisView> {
    // 1) validação estática + lista de domínios
    let url = parseSafeUrl(rawUrl);
    let resolver = this.d.registry.resolve(url);

    // 2) links curtos: segue redirecionamentos validando cada salto
    if (resolver.needsRedirect(url)) {
      url = await this.follow(url);
      resolver = this.d.registry.resolve(url);
    }

    const link = resolver.parse(url);
    const now = Date.now();
    const base = {
      deviceId,
      platform: link.platform,
      contentId: link.contentId,
      canonicalUrl: link.canonicalUrl,
      createdAt: new Date(now),
      expiresAt: new Date(now + this.d.analysisTtlMs),
    };

    try {
      resolver.assertAccessible(link);
    } catch (err) {
      return this.persistUnavailable(base, err);
    }

    // 3) cache curto para o mesmo link (evita martelar a plataforma)
    const cached = await this.d.repo.findRecentAvailableAnalysis(link.canonicalUrl, new Date(now - (this.d.cacheMs ?? 10 * 60_000)));
    if (cached) {
      const copy: AnalysisRecord = { ...cached, ...base, id: crypto.randomUUID() };
      await this.d.repo.insertAnalysis(copy);
      return toAnalysisView(copy);
    }

    if (!this.gate.tryAcquire()) throw Errors.busy('limite de análises simultâneas');
    try {
      const media = await this.d.extractor.extract(link.canonicalUrl, resolver);
      const rec: AnalysisRecord = {
        ...base,
        id: crypto.randomUUID(),
        available: true,
        info: media.info,
        qualities: media.qualities,
        formats: media.formats,
      };
      await this.d.repo.insertAnalysis(rec);
      return toAnalysisView(rec);
    } catch (err) {
      return this.persistUnavailable(base, err);
    } finally {
      this.gate.release();
    }
  }

  private async persistUnavailable(
    base: Omit<AnalysisRecord, 'id' | 'available' | 'info' | 'qualities' | 'formats' | 'reasonCode'>,
    err: unknown,
  ): Promise<AnalysisView> {
    if (!(err instanceof AppError) || !UNAVAILABLE_CODES.has(err.code)) throw err;
    logger.info({ code: err.code, detail: err.detail, url: base.canonicalUrl }, 'conteúdo indisponível');
    const rec: AnalysisRecord = {
      ...base,
      id: crypto.randomUUID(),
      available: false,
      reasonCode: err.code,
      info: {},
      qualities: [],
      formats: [],
    };
    await this.d.repo.insertAnalysis(rec);
    return toAnalysisView(rec);
  }
}
