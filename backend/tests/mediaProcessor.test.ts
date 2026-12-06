import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectContainer, MediaProcessor } from '../src/services/mediaProcessor';
import type { AppError } from '../src/utils/errors';
import { makeFixtures, tmpDir } from './helpers/media';

const dir = tmpDir();
let fx: ReturnType<typeof makeFixtures>;
const proc = (over = {}) =>
  new MediaProcessor({ ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', maxFileSizeBytes: 50_000_000, maxDurationSeconds: 60, timeoutMs: 60_000, ...over });
const failCode = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as AppError).code; }
  return 'NO_ERROR';
};
const work = () => fs.mkdtempSync(path.join(dir, 'w-'));
const copy = (src: string, w: string, name = 'source.mp4') => {
  const d = path.join(w, name);
  fs.copyFileSync(src, d);
  return d;
};

beforeAll(() => { fx = makeFixtures(dir); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('detectContainer', () => {
  it('lê a assinatura real, não a extensão', async () => {
    expect(await detectContainer(fx.h264)).toBe('mp4');
    expect(await detectContainer(fx.vp9)).toBe('matroska');
    expect(await detectContainer(fx.fakeMp4)).toBe('unknown');
    expect(await detectContainer(fx.empty)).toBe('unknown');
  });
});

describe('MediaProcessor.process', () => {
  it('H.264/AAC em MP4: preserva o arquivo original (sem reprocessar)', async () => {
    const w = work();
    const src = copy(fx.h264, w);
    const before = fs.readFileSync(src);
    const r = await proc().process(src, w);
    expect(r.action).toBe('none');
    expect(r.filePath).toBe(src);
    expect(fs.readFileSync(r.filePath).equals(before)).toBe(true);
    expect(r.probe.video).toMatchObject({ codec: 'h264', width: 320, height: 240 });
    expect(r.probe.durationSeconds).toBeGreaterThan(1.5);
    expect(r.thumbnailPath && fs.statSync(r.thumbnailPath).size).toBeGreaterThan(100);
  });
  it('H.264 em Matroska: apenas remux (sem recodificar vídeo)', async () => {
    const w = work();
    const src = copy(fx.mkvH264, w, 'source.mkv');
    const r = await proc().process(src, w);
    expect(r.action).toBe('remux');
    expect(r.probe.video.codec).toBe('h264');
    expect(await detectContainer(r.filePath)).toBe('mp4');
    expect(fs.existsSync(src)).toBe(false);
  });
  it('H.264 com áudio Opus: copia o vídeo e converte só o áudio', async () => {
    const w = work();
    const r = await proc().process(copy(fx.opusMp4, w), w);
    expect(r.action).toBe('audio');
    expect(r.probe.video.codec).toBe('h264');
    expect(r.probe.audio?.codec).toBe('aac');
  });
  it('HEVC: recodifica para H.264 por compatibilidade', async () => {
    const w = work();
    const r = await proc().process(copy(fx.hevc, w), w);
    expect(r.action).toBe('transcode');
    expect(r.probe.video.codec).toBe('h264');
    expect(r.probe.audio?.codec).toBe('aac');
  });
  it('VP9/WebM: recodifica', async () => {
    const w = work();
    const r = await proc().process(copy(fx.vp9, w, 'source.webm'), w);
    expect(r.action).toBe('transcode');
    expect(await detectContainer(r.filePath)).toBe('mp4');
  });
});

describe('MediaProcessor — arquivos inválidos e limites', () => {
  it('arquivo truncado/corrompido', async () => {
    const w = work();
    expect(await failCode(proc().process(copy(fx.truncated, w), w))).toBe('FILE_CORRUPTED');
  });
  it('texto disfarçado de .mp4 (assinatura falsa)', async () => {
    const w = work();
    expect(await failCode(proc().process(copy(fx.fakeMp4, w), w))).toBe('FILE_CORRUPTED');
  });
  it('arquivo vazio', async () => {
    const w = work();
    expect(await failCode(proc().process(copy(fx.empty, w), w))).toBe('FILE_CORRUPTED');
  });
  it('bytes aleatórios', async () => {
    const w = work();
    const f = path.join(w, 'source.mp4');
    fs.writeFileSync(f, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4000, 7)]));
    expect(await failCode(proc().process(f, w))).toBe('FILE_CORRUPTED');
  });
  it('acima do limite de tamanho', async () => {
    const w = work();
    expect(await failCode(proc({ maxFileSizeBytes: 1000 }).process(copy(fx.h264, w), w))).toBe('FILE_TOO_LARGE');
  });
  it('acima do limite de duração', async () => {
    const w = work();
    expect(await failCode(proc({ maxDurationSeconds: 0 }).process(copy(fx.h264, w), w))).toBe('DURATION_TOO_LONG');
  });
  it('cancelamento durante o processamento', async () => {
    const w = work();
    const ctrl = new AbortController();
    ctrl.abort();
    expect(await failCode(proc().process(copy(fx.hevc, w), w, ctrl.signal))).toBe('JOB_CANCELED');
  });
});
