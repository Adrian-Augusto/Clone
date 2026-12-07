import fs from 'node:fs/promises';
import path from 'node:path';
import { Errors } from '../utils/errors';
import { ExecAbortedError, ExecTimeoutError, safeExec } from '../utils/safeExec';
import { AppError } from '../utils/errors';

export interface MediaToolsConfig {
  ffmpeg: string;
  ffprobe: string;
  maxFileSizeBytes: number;
  maxDurationSeconds: number;
  /** Tempo máximo por operação do FFmpeg. */
  timeoutMs: number;
}

export interface ProbeResult {
  formatName: string;
  durationSeconds: number;
  sizeBytes: number;
  video: { codec: string; width: number; height: number; fps?: number; pixFmt?: string };
  audio?: { codec: string };
}

export type ContainerKind = 'mp4' | 'matroska' | 'mpegts' | 'unknown';

export interface ProcessedMedia {
  filePath: string;
  thumbnailPath?: string;
  probe: ProbeResult;
  /** 'none' = arquivo original preservado; 'remux' = só troca de contêiner; 'transcode' = recodificado. */
  action: 'none' | 'remux' | 'audio' | 'transcode';
}

/** Lê os primeiros bytes e identifica o contêiner pela assinatura real, ignorando a extensão. */
export async function detectContainer(file: string): Promise<ContainerKind> {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buf, 0, 16, 0);
    if (bytesRead < 12) return 'unknown';
    if (buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'mp4';
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'matroska';
    if (buf[0] === 0x47 && bytesRead >= 12) return 'mpegts';
    return 'unknown';
  } finally {
    await fh.close();
  }
}

function mapError(err: unknown, fallback: (m: string) => AppError): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof ExecTimeoutError) return Errors.timeout(err.message);
  if (err instanceof ExecAbortedError) return new AppError('JOB_CANCELED', 409, err.message);
  return fallback((err as Error).message);
}

export class MediaProcessor {
  constructor(private readonly cfg: MediaToolsConfig) {}

  async probe(file: string, signal?: AbortSignal): Promise<ProbeResult> {
    let res;
    try {
      res = await safeExec(
        this.cfg.ffprobe,
        ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', file],
        { timeoutMs: 30_000, signal },
      );
    } catch (err) {
      throw mapError(err, (m) => Errors.corrupted(`ffprobe: ${m}`));
    }
    if (res.code !== 0) throw Errors.corrupted(`ffprobe código ${res.code}: ${res.stderr.slice(0, 300)}`);

    let json: {
      format?: { format_name?: string; duration?: string; size?: string };
      streams?: Array<Record<string, unknown>>;
    };
    try {
      json = JSON.parse(res.stdout);
    } catch {
      throw Errors.corrupted('ffprobe devolveu JSON inválido');
    }
    const streams = json.streams ?? [];
    const v = streams.find((s) => s.codec_type === 'video' && s.disposition && (s.disposition as Record<string, number>).attached_pic !== 1)
      ?? streams.find((s) => s.codec_type === 'video');
    if (!v) throw Errors.corrupted('arquivo sem faixa de vídeo');
    const a = streams.find((s) => s.codec_type === 'audio');

    const width = Number(v.width ?? 0);
    const height = Number(v.height ?? 0);
    if (!width || !height) throw Errors.corrupted('dimensões de vídeo ausentes');

    const durationSeconds = Number(json.format?.duration ?? v.duration ?? 0);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw Errors.corrupted('duração ausente');
    const stat = await fs.stat(file);

    const rate = String(v.avg_frame_rate ?? '0/1').split('/');
    const fps = Number(rate[1]) ? Number(rate[0]) / Number(rate[1]) : undefined;

    const result: ProbeResult = {
      formatName: json.format?.format_name ?? 'unknown',
      durationSeconds,
      sizeBytes: stat.size,
      video: {
        codec: String(v.codec_name ?? 'unknown'),
        width,
        height,
        ...(fps && Number.isFinite(fps) ? { fps: Math.round(fps * 100) / 100 } : {}),
        ...(typeof v.pix_fmt === 'string' ? { pixFmt: v.pix_fmt } : {}),
      },
    };
    if (a) result.audio = { codec: String(a.codec_name ?? 'unknown') };
    return result;
  }

  /** Verifica assinatura, limites e integridade do contêiner (remux sem decodificar para sair `-f null`). */
  async validate(file: string, signal?: AbortSignal): Promise<{ probe: ProbeResult; container: ContainerKind }> {
    const stat = await fs.stat(file);
    if (stat.size === 0) throw Errors.corrupted('arquivo vazio');
    if (stat.size > this.cfg.maxFileSizeBytes) throw Errors.tooLarge(`${stat.size} bytes`);

    const container = await detectContainer(file);
    if (container === 'unknown') throw Errors.corrupted('assinatura de arquivo não reconhecida');

    const probe = await this.probe(file, signal);
    if (probe.durationSeconds > this.cfg.maxDurationSeconds + 1) throw Errors.tooLong(`${probe.durationSeconds}s`);

    // Percorre todos os pacotes: detecta truncamento e dados quebrados sem custo de decodificação.
    try {
      const r = await safeExec(
        this.cfg.ffmpeg,
        ['-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'],
        { timeoutMs: this.cfg.timeoutMs, signal },
      );
      if (r.code !== 0 || r.stderr.trim()) throw Errors.corrupted(`integridade: ${r.stderr.slice(0, 300)}`);
    } catch (err) {
      throw mapError(err, (m) => Errors.corrupted(`integridade: ${m}`));
    }
    return { probe, container };
  }

  /**
   * Garante um MP4 H.264/AAC reproduzível. Só mexe no arquivo quando necessário,
   * preservando a qualidade original sempre que possível.
   */
  async makeCompatible(
    source: string,
    outDir: string,
    validated: { probe: ProbeResult; container: ContainerKind },
    signal?: AbortSignal,
  ): Promise<{ filePath: string; action: ProcessedMedia['action'] }> {
    const { probe, container } = validated;
    const videoOk = probe.video.codec === 'h264' && (!probe.video.pixFmt || probe.video.pixFmt === 'yuv420p');
    const audioOk = !probe.audio || probe.audio.codec === 'aac';

    // Sempre gera um MP4 só com vídeo e áudio, sem metadados (título, autor, data, local, encoder, capítulos).
    // Quando o vídeo/áudio já são compatíveis, apenas copia os fluxos: a imagem e o som não são alterados.
    void container;
    let out = path.join(outDir, 'video.mp4');
    if (path.resolve(out) === path.resolve(source)) out = path.join(outDir, 'video-limpo.mp4');
    const args = ['-v', 'error', '-y', '-i', source, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
      '-map_metadata', '-1', '-map_chapters', '-1',
      '-metadata:s:v:0', 'handler_name=', '-metadata:s:a:0', 'handler_name=',
      '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact'];
    let action: ProcessedMedia['action'];
    if (videoOk) {
      args.push('-c:v', 'copy');
      if (audioOk) {
        args.push('-c:a', 'copy');
        action = 'remux';
      } else {
        args.push('-c:a', 'aac', '-b:a', '192k');
        action = 'audio';
      }
    } else {
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p');
      args.push(...(audioOk ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k']));
      action = 'transcode';
    }
    // Caminho de saída absoluto e gerado por nós; nada vindo do usuário.
    args.push('-movflags', '+faststart', out);

    try {
      const r = await safeExec(this.cfg.ffmpeg, args, { timeoutMs: this.cfg.timeoutMs, signal });
      if (r.code !== 0) throw Errors.extraction(`ffmpeg: ${r.stderr.slice(0, 300)}`);
    } catch (err) {
      throw mapError(err, (m) => Errors.extraction(`ffmpeg: ${m}`));
    }
    await fs.rm(source, { force: true });
    return { filePath: out, action };
  }

  async thumbnail(file: string, outFile: string, durationSeconds: number, signal?: AbortSignal): Promise<string | undefined> {
    const at = Math.max(0, Math.min(1, durationSeconds / 2));
    try {
      const r = await safeExec(
        this.cfg.ffmpeg,
        ['-v', 'error', '-y', '-ss', at.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', outFile],
        { timeoutMs: 30_000, signal },
      );
      if (r.code !== 0) return undefined;
      const st = await fs.stat(outFile);
      return st.size > 0 ? outFile : undefined;
    } catch (err) {
      if (err instanceof ExecAbortedError) throw mapError(err, Errors.internal);
      return undefined; // miniatura é opcional
    }
  }

  async process(source: string, outDir: string, signal?: AbortSignal): Promise<ProcessedMedia> {
    const validated = await this.validate(source, signal);
    const { filePath, action } = await this.makeCompatible(source, outDir, validated, signal);
    // Revalida o resultado final (principalmente se houve recodificação).
    const finalProbe = action === 'none' ? validated.probe : (await this.validate(filePath, signal)).probe;
    const thumb = await this.thumbnail(filePath, path.join(outDir, 'thumb.jpg'), finalProbe.durationSeconds, signal);
    return { filePath, ...(thumb ? { thumbnailPath: thumb } : {}), probe: finalProbe, action };
  }
}
