import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppError } from '../src/utils/errors';
import { DEVICE, OTHER_DEVICE, createStack, tt } from './helpers/stack';
import { waitFor } from './helpers/media';

const stacks: Array<{ dispose: () => Promise<void> }> = [];
afterEach(async () => { await Promise.all(stacks.splice(0).map((s) => s.dispose())); });
const make = async (o = {}) => { const s = await createStack(o); stacks.push(s); return s; };
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as AppError).code; } return 'NO_ERROR'; };

async function analyzeAndQueue(s: Awaited<ReturnType<typeof make>>, user: string, quality = 'best', id = '1234567890123', device = DEVICE) {
  const a = await s.analysis.analyze(tt(user, id), device);
  const job = await s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality, deviceId: device });
  return { a, job };
}

describe('análise', () => {
  it('conteúdo disponível', async () => {
    const s = await make();
    const a = await s.analysis.analyze(tt('someone'), DEVICE);
    expect(a).toMatchObject({ available: true, platform: 'tiktok', formats: ['mp4'] });
    expect(a.qualities.length).toBe(3);
    expect(a.video?.durationSeconds).toBe(2);
  });
  it('conteúdo privado: indisponível, com motivo amigável (sem texto técnico)', async () => {
    const s = await make();
    const a = await s.analysis.analyze(tt('privateuser'), DEVICE);
    expect(a.available).toBe(false);
    expect(a.reason?.code).toBe('CONTENT_PRIVATE');
    expect(a.reason?.message).not.toMatch(/yt-dlp|ERROR|extractor/i);
    expect(a.qualities).toEqual([]);
  });
  it('vídeo removido', async () => {
    const s = await make();
    expect((await s.analysis.analyze(tt('gone'), DEVICE)).reason?.code).toBe('CONTENT_UNAVAILABLE');
  });
  it('falha de extração é erro (não vira "indisponível")', async () => {
    const s = await make();
    expect(await code(s.analysis.analyze(tt('brokenext'), DEVICE))).toBe('EXTRACTION_FAILED');
  });
  it('vídeo longo demais', async () => {
    const s = await make();
    expect((await s.analysis.analyze(tt('longvideo'), DEVICE)).reason?.code).toBe('DURATION_TOO_LONG');
  });
  it('Stories do Instagram são recusados sem tentar acessar', async () => {
    const s = await make();
    const a = await s.analysis.analyze('https://www.instagram.com/stories/someone/3012345678901234567/', DEVICE);
    expect(a).toMatchObject({ available: false, reason: { code: 'LOGIN_REQUIRED' } });
  });
  it('domínio não permitido', async () => {
    const s = await make();
    expect(await code(s.analysis.analyze('https://example.com/v', DEVICE))).toBe('UNSUPPORTED_PLATFORM');
  });
  it('link curto segue redirecionamento seguro', async () => {
    let followed = '';
    const s = await make({
      followRedirects: async (u: URL) => { followed = u.toString(); return new URL('https://www.tiktok.com/@someone/video/7234567890123456789'); },
    });
    const a = await s.analysis.analyze('https://vm.tiktok.com/ZM123/', DEVICE);
    expect(followed).toBe('https://vm.tiktok.com/ZM123/');
    expect(a.available).toBe(true);
  });
  it('reaproveita análise recente do mesmo link (cache)', async () => {
    const s = await make();
    const a1 = await s.analysis.analyze(tt('someone'), DEVICE);
    const a2 = await s.analysis.analyze(tt('someone'), OTHER_DEVICE);
    expect(a2.analysisId).not.toBe(a1.analysisId);
    expect(a2.qualities).toEqual(a1.qualities);
  });
});

describe('criação de downloads', () => {
  it('valida análise, dono, formato e qualidade', async () => {
    const s = await make();
    const a = await s.analysis.analyze(tt('someone'), DEVICE);
    expect(await code(s.jobs.create({ analysisId: crypto.randomUUID(), format: 'mp4', quality: 'best', deviceId: DEVICE }))).toBe('ANALYSIS_NOT_FOUND');
    expect(await code(s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality: 'best', deviceId: OTHER_DEVICE }))).toBe('ANALYSIS_NOT_FOUND');
    expect(await code(s.jobs.create({ analysisId: a.analysisId, format: 'avi', quality: 'best', deviceId: DEVICE }))).toBe('INVALID_QUALITY');
    expect(await code(s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality: '2160p', deviceId: DEVICE }))).toBe('INVALID_QUALITY');
  });
  it('não baixa conteúdo privado', async () => {
    const s = await make();
    const a = await s.analysis.analyze(tt('privateuser'), DEVICE);
    expect(await code(s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality: 'best', deviceId: DEVICE }))).toBe('CONTENT_PRIVATE');
  });
  it('análise expirada', async () => {
    const s = await make();
    const a = await s.analysis.analyze(tt('someone'), DEVICE);
    s.repo.analyses.get(a.analysisId)!.expiresAt = new Date(Date.now() - 1000);
    expect(await code(s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality: 'best', deviceId: DEVICE }))).toBe('ANALYSIS_EXPIRED');
  });
  it('tamanho estimado acima do limite é recusado antes de enfileirar', async () => {
    const s = await make({ maxFileSizeBytes: 100_000 });
    const a = await s.analysis.analyze(tt('someone'), DEVICE);
    expect(await code(s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality: 'best', deviceId: DEVICE }))).toBe('FILE_TOO_LARGE');
  });
  it('disco cheio: servidor ocupado', async () => {
    const s = await make({ hasDiskSpace: async () => false });
    const a = await s.analysis.analyze(tt('someone'), DEVICE);
    expect(await code(s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality: 'best', deviceId: DEVICE }))).toBe('SERVER_BUSY');
  });
  it('tarefas duplicadas devolvem o mesmo job', async () => {
    const s = await make();
    const { a, job } = await analyzeAndQueue(s, 'someone');
    const again = await s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality: 'best', deviceId: DEVICE });
    expect(again.id).toBe(job.id);
    expect(again.deduplicated).toBe(true);
    expect(s.repo.jobs.size).toBe(1);
  });
  it('limite de tarefas ativas por dispositivo', async () => {
    const s = await make({ maxQueuedPerDevice: 2 });
    await analyzeAndQueue(s, 'u1', 'best', '1234567890001');
    await analyzeAndQueue(s, 'u2', 'best', '1234567890002');
    expect(await code(analyzeAndQueue(s, 'u3', 'best', '1234567890003'))).toBe('TOO_MANY_JOBS');
    expect(await s.repo.countActiveByDevice(DEVICE)).toBe(2); // a excedente foi cancelada
    // outro dispositivo não é afetado
    await analyzeAndQueue(s, 'u3', 'best', '1234567890003', OTHER_DEVICE);
  });
  it('um dispositivo não enxerga nem cancela jobs de outro', async () => {
    const s = await make();
    const { job } = await analyzeAndQueue(s, 'someone');
    expect(await code(s.jobs.get(job.id, OTHER_DEVICE))).toBe('JOB_NOT_FOUND');
    expect(await code(s.jobs.cancelOrDelete(job.id, OTHER_DEVICE))).toBe('JOB_NOT_FOUND');
  });
});

describe('worker: fluxo completo com FFmpeg real', () => {
  it('processa, grava o arquivo, miniatura e libera a pasta temporária', async () => {
    const s = await make();
    const { job } = await analyzeAndQueue(s, 'someone');
    s.runner.start();
    await waitFor(async () => (await s.jobs.get(job.id, DEVICE)).status === 'completed');
    const v = await s.jobs.get(job.id, DEVICE);
    expect(v.progress).toBe(100);
    expect(v.file).toMatchObject({ name: 'Video de Teste acaodemo.mp4', codec: 'h264', width: 320, height: 240 });
    expect(v.file?.sizeBytes).toBeGreaterThan(1000);
    expect(v.file?.downloadUrl).toContain(`/api/v1/media/jobs/${job.id}/file?exp=`);
    expect(v.file?.thumbnailUrl).toContain('/thumbnail?');
    expect(fs.existsSync(path.join(s.storageRoot, 'files', job.id, 'video.mp4'))).toBe(true);
    expect(fs.existsSync(path.join(s.storageRoot, 'tmp', job.id))).toBe(false);
  });
  it('HEVC é recodificado para H.264', async () => {
    const s = await make();
    const { job } = await analyzeAndQueue(s, 'hevcuser');
    s.runner.start();
    await waitFor(async () => ['completed', 'failed'].includes((await s.jobs.get(job.id, DEVICE)).status));
    expect((await s.jobs.get(job.id, DEVICE)).file?.codec).toBe('h264');
  });
  it('arquivo corrompido: job falha com mensagem amigável e nada fica no disco', async () => {
    const s = await make();
    const { job } = await analyzeAndQueue(s, 'corrupt');
    s.runner.start();
    await waitFor(async () => (await s.jobs.get(job.id, DEVICE)).status === 'failed');
    const v = await s.jobs.get(job.id, DEVICE);
    expect(v.error?.code).toBe('FILE_CORRUPTED');
    expect(v.error?.message).not.toMatch(/ffprobe|ffmpeg|stderr/i);
    expect(v.file).toBeUndefined();
    expect(fs.existsSync(path.join(s.storageRoot, 'tmp', job.id))).toBe(false);
    expect(fs.existsSync(path.join(s.storageRoot, 'files', job.id))).toBe(false);
  });
  it('arquivo maior que o limite', async () => {
    const s = await make();
    const { job } = await analyzeAndQueue(s, 'hugefile');
    s.runner.start();
    await waitFor(async () => (await s.jobs.get(job.id, DEVICE)).status === 'failed');
    expect((await s.jobs.get(job.id, DEVICE)).error?.code).toBe('FILE_TOO_LARGE');
  });
  it('timeout do job', async () => {
    const s = await make({ jobTimeoutMs: 500 });
    const { job } = await analyzeAndQueue(s, 'slowdl');
    s.runner.start();
    await waitFor(async () => (await s.jobs.get(job.id, DEVICE)).status === 'failed', 10000);
    expect((await s.jobs.get(job.id, DEVICE)).error?.code).toBe('TIMEOUT');
  });
});

describe('cancelamento', () => {
  it('job na fila é cancelado imediatamente e nunca roda', async () => {
    const s = await make();
    const { job } = await analyzeAndQueue(s, 'someone');
    const r = await s.jobs.cancelOrDelete(job.id, DEVICE);
    expect(r.accepted).toBe(true);
    expect(r.view.status).toBe('canceled');
    s.runner.start();
    await new Promise((r2) => setTimeout(r2, 200));
    expect((await s.jobs.get(job.id, DEVICE)).status).toBe('canceled');
    expect(fs.existsSync(path.join(s.storageRoot, 'files', job.id))).toBe(false);
  });
  it('job em andamento: o processo externo é interrompido e a pasta temporária removida', async () => {
    const s = await make();
    const { job } = await analyzeAndQueue(s, 'slowdl');
    s.runner.start();
    await waitFor(async () => (await s.jobs.get(job.id, DEVICE)).status === 'processing');
    const t0 = Date.now();
    const r = await s.jobs.cancelOrDelete(job.id, DEVICE);
    expect(r.accepted).toBe(true);
    await waitFor(async () => (await s.jobs.get(job.id, DEVICE)).status === 'canceled', 5000);
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(s.runner.running).toBe(0);
    expect(fs.existsSync(path.join(s.storageRoot, 'tmp', job.id))).toBe(false);
  });
  it('DELETE em job concluído apaga o arquivo na hora', async () => {
    const s = await make();
    const { job } = await analyzeAndQueue(s, 'someone');
    s.runner.start();
    await waitFor(async () => (await s.jobs.get(job.id, DEVICE)).status === 'completed');
    const r = await s.jobs.cancelOrDelete(job.id, DEVICE);
    expect(r.accepted).toBe(false);
    expect(r.view.status).toBe('expired');
    expect(fs.existsSync(path.join(s.storageRoot, 'files', job.id))).toBe(false);
  });
});

describe('concorrência', () => {
  it('nunca executa mais tarefas simultâneas que o limite e conclui todas', async () => {
    const s = await make({ maxConcurrent: 2, maxQueuedPerDevice: 10 });
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push((await analyzeAndQueue(s, `user${i}`, 'best', `12345678900${i}0`)).job.id);
    let peak = 0;
    const sampler = setInterval(() => { peak = Math.max(peak, s.runner.running); }, 5);
    s.runner.start();
    await waitFor(async () => {
      const jobs = await Promise.all(ids.map((id) => s.jobs.get(id, DEVICE)));
      return jobs.every((j) => j.status === 'completed');
    }, 60000);
    clearInterval(sampler);
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(2);
  }, 90000);
  it('dois workers nunca pegam o mesmo job', async () => {
    const s = await make();
    await analyzeAndQueue(s, 'someone');
    const [a, b] = await Promise.all([s.repo.claimNext('w1'), s.repo.claimNext('w2')]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
  });
});
