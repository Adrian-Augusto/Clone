import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { AnalysisService } from '../services/analysisService';
import type { JobService } from '../services/jobService';
import type { Repository } from '../services/repository';
import type { StorageProvider } from '../storage';
import { AppError, Errors } from '../utils/errors';
import { sanitizeFileName } from '../utils/sanitize';
import { verifyFileSignature, type FileKind } from '../utils/signing';

const analyzeSchema = z.object({ url: z.string().min(8).max(2048) }).strict();
const downloadSchema = z
  .object({
    analysisId: z.uuid(),
    format: z.literal('mp4'),
    quality: z.string().regex(/^(best|\d{3,4}p)$/),
  })
  .strict();
const idSchema = z.uuid();
const signedSchema = z.object({ exp: z.coerce.number().int(), sig: z.string().min(20).max(100) });

export interface MediaControllerDeps {
  analysis: AnalysisService;
  jobs: JobService;
  repo: Repository;
  storage: StorageProvider;
  secret: string;
}

export class MediaController {
  constructor(private readonly d: MediaControllerDeps) {}

  analyze = async (req: Request, res: Response): Promise<void> => {
    const { url } = analyzeSchema.parse(req.body);
    res.status(200).json(await this.d.analysis.analyze(url, req.deviceId));
  };

  download = async (req: Request, res: Response): Promise<void> => {
    const body = downloadSchema.parse(req.body);
    const job = await this.d.jobs.create({ ...body, deviceId: req.deviceId });
    res.status(job.deduplicated ? 200 : 202).json(job);
  };

  quota = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.d.jobs.quota(req.deviceId));
  };

  getJob = async (req: Request, res: Response): Promise<void> => {
    const id = idSchema.parse(req.params.id);
    res.json(await this.d.jobs.get(id, req.deviceId));
  };

  listJobs = async (req: Request, res: Response): Promise<void> => {
    res.json({ jobs: await this.d.jobs.list(req.deviceId) });
  };

  cancel = async (req: Request, res: Response): Promise<void> => {
    const id = idSchema.parse(req.params.id);
    const { view, accepted } = await this.d.jobs.cancelOrDelete(id, req.deviceId);
    res.status(accepted ? 202 : 200).json(view);
  };

  file = (kind: FileKind) => async (req: Request, res: Response): Promise<void> => {
    const id = idSchema.parse(req.params.id);
    const q = signedSchema.parse(req.query);
    // O link temporário assinado é a autorização; falha genérica para não revelar nada.
    if (!verifyFileSignature({ secret: this.d.secret, jobId: id, kind, exp: q.exp, sig: q.sig })) throw Errors.forbidden();

    const job = await this.d.repo.getJob(id);
    if (!job) throw Errors.jobNotFound();
    if (job.status === 'expired') throw Errors.fileExpired();
    if (job.status !== 'completed') throw Errors.jobNotReady();
    const key = kind === 'file' ? job.fileKey : job.thumbnailKey;
    if (!key) throw Errors.fileExpired();

    const contentType = kind === 'file' ? 'video/mp4' : 'image/jpeg';
    const downloadName = kind === 'file' ? (job.fileName ?? 'video.mp4') : 'thumbnail.jpg';
    const safeName = sanitizeFileName(downloadName.replace(/\.[^.]+$/, '')) + (kind === 'file' ? '.mp4' : '.jpg');

    const redirect = await this.d.storage.temporaryUrl(key, 300, safeName, contentType);
    if (redirect) {
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(302, redirect);
      return;
    }

    // Transmissão local em streaming, com suporte a Range (retomada de download).
    let range: { start: number; end?: number } | undefined;
    const rangeHeader = req.header('range');
    const stat = await this.d.storage.read(key, { start: 0, end: 0 });
    stat.stream.destroy();
    const total = stat.sizeBytes;
    if (rangeHeader) {
      const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
      if (!m || (m[1] === '' && m[2] === '')) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      let start: number;
      let end: number | undefined;
      if (m[1] === '') {
        const suffix = Number(m[2]);
        start = Math.max(0, total - suffix);
      } else {
        start = Number(m[1]);
        end = m[2] ? Number(m[2]) : undefined;
      }
      if (start >= total || (end !== undefined && end < start)) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      range = { start, ...(end !== undefined ? { end } : {}) };
    }

    const out = await this.d.storage.read(key, range);
    res.status(range ? 206 : 200);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(out.end - out.start + 1));
    if (range) res.setHeader('Content-Range', `bytes ${out.start}-${out.end}/${out.sizeBytes}`);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await pipeline(out.stream, res);
    } catch (err) {
      // Cliente desconectou no meio: comportamento normal, não é erro do servidor.
      if ((err as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') throw new AppError('INTERNAL', 500, (err as Error).message);
    }
  };
}
