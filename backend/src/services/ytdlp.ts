import fs from 'node:fs/promises';
import path from 'node:path';
import type { PlatformResolver, QualityOption, ExtractedMedia } from '../platforms';
import { AppError, Errors } from '../utils/errors';
import { ExecAbortedError, ExecTimeoutError, safeExec } from '../utils/safeExec';
import { logger } from '../utils/logger';

export interface YtdlpConfig {
  binary: string;
  analyzeTimeoutMs: number;
  downloadTimeoutMs: number;
  maxFileSizeBytes: number;
  maxDurationSeconds: number;
}

interface RawFormat {
  format_id?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  filesize?: number | null;
  filesize_approx?: number | null;
}

interface RawInfo {
  id?: string;
  title?: string;
  fulltitle?: string;
  description?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  thumbnail?: string;
  width?: number;
  height?: number;
  formats?: RawFormat[];
  _type?: string;
  entries?: unknown[];
}

const BASE_ARGS = ['--ignore-config', '--no-warnings', '--no-playlist', '--no-cache-dir', '--socket-timeout', '15'];

/** Transforma o JSON do yt-dlp em qualidades. Só inclui dados que a plataforma de fato informou. */
export function buildMedia(raw: RawInfo): ExtractedMedia {
  const formats = (raw.formats ?? []).filter((f) => f.vcodec && f.vcodec !== 'none');
  const audioOnly = (raw.formats ?? []).filter((f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none');
  const bestAudioSize = audioOnly
    .map((f) => f.filesize ?? f.filesize_approx ?? 0)
    .reduce((a, b) => Math.max(a, b), 0);

  const byHeight = new Map<number, RawFormat>();
  for (const f of formats) {
    const h = f.height ?? 0;
    if (!h) continue;
    const prev = byHeight.get(h);
    const size = f.filesize ?? f.filesize_approx ?? 0;
    const prevSize = prev ? (prev.filesize ?? prev.filesize_approx ?? 0) : -1;
    if (!prev || size > prevSize) byHeight.set(h, f);
  }

  const toOption = (f: RawFormat, id: string, label: string): QualityOption => {
    const size = f.filesize ?? f.filesize_approx ?? 0;
    const hasAudio = f.acodec && f.acodec !== 'none';
    const total = size ? size + (hasAudio ? 0 : bestAudioSize) : 0;
    const opt: QualityOption = { id, label };
    if (f.height) opt.height = f.height;
    if (f.width) opt.width = f.width;
    if (f.fps) opt.fps = Math.round(f.fps);
    if (total > 0) {
      opt.sizeBytes = total;
      opt.sizeIsApproximate = !f.filesize || !hasAudio;
    }
    return opt;
  };

  const heights = [...byHeight.keys()].sort((a, b) => b - a);
  const qualities: QualityOption[] = heights.map((h) => {
    const f = byHeight.get(h) as RawFormat;
    // O id (`<altura>p`) alimenta o seletor do yt-dlp; o rótulo mostra as dimensões reais.
    return toOption(f, `${h}p`, f.width ? `${f.width}×${h}` : `${h}p`);
  });
  if (qualities.length > 0) {
    const top = { ...(qualities[0] as QualityOption), id: 'best', label: 'Melhor disponível' };
    qualities.unshift(top);
  } else if (formats.length > 0 || raw.formats === undefined) {
    // A plataforma não informou resolução: oferecemos apenas "melhor disponível".
    qualities.push({ id: 'best', label: 'Melhor disponível' });
  }

  const info: ExtractedMedia['info'] = {};
  const title = raw.title ?? raw.fulltitle;
  if (title) info.title = title.slice(0, 200);
  const uploader = raw.uploader ?? raw.channel;
  if (uploader) info.uploader = uploader.slice(0, 100);
  if (typeof raw.duration === 'number' && raw.duration > 0) info.durationSeconds = Math.round(raw.duration);
  if (raw.thumbnail && /^https:\/\//.test(raw.thumbnail)) info.thumbnailUrl = raw.thumbnail;
  const top = qualities.find((q) => q.height);
  if (raw.width) info.width = raw.width;
  else if (top?.width) info.width = top.width;
  if (raw.height) info.height = raw.height;
  else if (top?.height) info.height = top.height;

  return { info, qualities, formats: ['mp4'] };
}

export function formatSelector(quality: string): string {
  if (quality === 'best') return 'bv*+ba/b';
  const m = quality.match(/^(\d{3,4})p$/);
  if (!m) throw Errors.invalidQuality();
  const h = Number(m[1]);
  return `bv*[height<=${h}]+ba/b[height<=${h}]/b`;
}

export class YtdlpClient {
  constructor(private readonly cfg: YtdlpConfig) {}

  async version(): Promise<string> {
    const r = await safeExec(this.cfg.binary, ['--version'], { timeoutMs: 10_000 });
    return r.stdout.trim();
  }

  async extract(url: string, resolver: PlatformResolver, signal?: AbortSignal): Promise<ExtractedMedia> {
    let res;
    try {
      res = await safeExec(this.cfg.binary, [...BASE_ARGS, '-J', '--', url], {
        timeoutMs: this.cfg.analyzeTimeoutMs,
        signal,
        maxStdoutBytes: 15 * 1024 * 1024,
      });
    } catch (err) {
      throw this.mapExecError(err);
    }
    if (res.code !== 0) throw resolver.classifyExtractionError(res.stderr || 'yt-dlp falhou sem mensagem');

    let raw: RawInfo;
    try {
      raw = JSON.parse(res.stdout) as RawInfo;
    } catch {
      throw Errors.extraction('JSON inválido do extrator');
    }
    if (raw._type === 'playlist' && Array.isArray(raw.entries) && raw.entries.length !== 1) {
      throw Errors.unavailable('link aponta para uma coleção, não para um vídeo único');
    }
    const media = buildMedia(raw);
    if (media.qualities.length === 0) throw Errors.unavailable('nenhum formato de vídeo encontrado');
    if (media.info.durationSeconds && media.info.durationSeconds > this.cfg.maxDurationSeconds) {
      throw Errors.tooLong(`${media.info.durationSeconds}s`);
    }
    return media;
  }

  /**
   * Baixa para `outDir` com nome fixo (nada controlado pelo usuário vira caminho).
   * Retorna o caminho do arquivo gerado.
   */
  async download(opts: {
    url: string;
    quality: string;
    outDir: string;
    resolver: PlatformResolver;
    signal?: AbortSignal;
    onProgress?: (percent: number) => void;
  }): Promise<string> {
    const args = [
      ...BASE_ARGS,
      '-f',
      formatSelector(opts.quality),
      '--merge-output-format',
      'mp4',
      '--max-filesize',
      String(this.cfg.maxFileSizeBytes),
      '--match-filter',
      `duration <=? ${this.cfg.maxDurationSeconds}`,
      '--retries',
      '3',
      '--newline',
      '--no-part',
      '--no-mtime',
      '-o',
      path.join(opts.outDir, 'source.%(ext)s'),
      '--',
      opts.url,
    ];
    let res;
    try {
      res = await safeExec(this.cfg.binary, args, {
        timeoutMs: this.cfg.downloadTimeoutMs,
        signal: opts.signal,
        maxStdoutBytes: 1024 * 1024,
        onLine: (line) => {
          const m = line.match(/\[download\]\s+(\d{1,3}(?:\.\d+)?)%/);
          if (m && opts.onProgress) opts.onProgress(Math.min(100, Number(m[1])));
        },
      });
    } catch (err) {
      throw this.mapExecError(err);
    }
    if (res.code !== 0) {
      if (/larger than max-filesize|File is larger/i.test(res.stderr)) throw Errors.tooLarge(res.stderr.slice(0, 300));
      throw opts.resolver.classifyExtractionError(res.stderr || 'yt-dlp falhou sem mensagem');
    }

    const files = (await fs.readdir(opts.outDir)).filter((f) => f.startsWith('source.') && !f.endsWith('.part') && !f.endsWith('.ytdl'));
    if (files.length === 0) {
      // --max-filesize / --match-filter fazem o yt-dlp sair com 0 sem baixar nada
      const out = res.stderr + res.stdout;
      if (/does not pass filter/i.test(out)) throw Errors.tooLong();
      if (/larger than|max-filesize/i.test(out)) throw Errors.tooLarge();
      throw Errors.unavailable('o extrator não gerou arquivo');
    }
    const stats = await Promise.all(files.map(async (f) => ({ f, s: (await fs.stat(path.join(opts.outDir, f))).size })));
    stats.sort((a, b) => b.s - a.s);
    logger.debug({ files }, 'arquivos gerados pelo yt-dlp');
    return path.join(opts.outDir, (stats[0] as { f: string }).f);
  }

  private mapExecError(err: unknown): AppError {
    if (err instanceof AppError) return err;
    if (err instanceof ExecTimeoutError) return Errors.timeout(err.message);
    if (err instanceof ExecAbortedError) return new AppError('JOB_CANCELED', 409, err.message);
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return Errors.internal('yt-dlp não encontrado no PATH');
    return Errors.extraction((err as Error).message);
  }
}
