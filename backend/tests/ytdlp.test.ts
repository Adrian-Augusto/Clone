import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../src/platforms';
import { safeExec } from '../src/utils/safeExec';
import { buildMedia, formatSelector, YtdlpClient } from '../src/services/ytdlp';
import type { AppError } from '../src/utils/errors';
import { makeFixtures, tmpDir } from './helpers/media';
import { writeFakeYtdlp } from './helpers/fakeYtdlp';

const reg = createDefaultRegistry();
const tiktok = reg.byPlatform('tiktok');
const instagram = reg.byPlatform('instagram');
const dir = tmpDir();
let fake: string;

beforeAll(() => {
  fake = writeFakeYtdlp(dir, makeFixtures(dir));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const client = (over: Partial<ConstructorParameters<typeof YtdlpClient>[0]> = {}) =>
  new YtdlpClient({ binary: fake, analyzeTimeoutMs: 5000, downloadTimeoutMs: 10000, maxFileSizeBytes: 50_000_000, maxDurationSeconds: 600, ...over });
const failCode = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as AppError).code; }
  return 'NO_ERROR';
};
const tt = (user: string) => `https://www.tiktok.com/@${user}/video/1234567890123`;

describe('buildMedia', () => {
  it('lista só o que a plataforma informou', () => {
    const m = buildMedia({
      title: 'x', duration: 12.4, thumbnail: 'https://cdn/x.jpg',
      formats: [
        { vcodec: 'none', acodec: 'aac', filesize: 1000 },
        { vcodec: 'h264', acodec: 'none', height: 720, width: 404, filesize: 5000 },
        { vcodec: 'h264', acodec: 'aac', height: 360, width: 202, filesize_approx: 2000 },
      ],
    });
    expect(m.qualities.map((q) => q.id)).toEqual(['best', '720p', '360p']);
    expect(m.qualities[1]).toMatchObject({ height: 720, sizeBytes: 6000, sizeIsApproximate: true }); // vídeo + áudio
    expect(m.qualities[2]).toMatchObject({ sizeBytes: 2000, sizeIsApproximate: true });
    expect(m.info).toMatchObject({ title: 'x', durationSeconds: 12, thumbnailUrl: 'https://cdn/x.jpg', height: 720 });
  });
  it('não inventa tamanho nem resolução', () => {
    const m = buildMedia({ formats: [{ vcodec: 'h264', acodec: 'aac' }] });
    expect(m.qualities).toEqual([{ id: 'best', label: 'Melhor disponível' }]);
    expect(m.info.durationSeconds).toBeUndefined();
    expect(m.info.thumbnailUrl).toBeUndefined();
  });
  it('ignora miniatura não-https', () => {
    expect(buildMedia({ thumbnail: 'http://x/y.jpg', formats: [{ vcodec: 'h264', height: 480 }] }).info.thumbnailUrl).toBeUndefined();
  });
});

describe('formatSelector', () => {
  it('gera seletores seguros e rejeita lixo', () => {
    expect(formatSelector('best')).toBe('bv*+ba/b');
    expect(formatSelector('720p')).toContain('height<=720');
    expect(() => formatSelector('720p; rm -rf /')).toThrow();
    expect(() => formatSelector('abc')).toThrow();
  });
});

describe('YtdlpClient.extract', () => {
  it('extrai informações', async () => {
    const m = await client().extract(tt('someone'), tiktok);
    expect(m.qualities.map((q) => q.id)).toEqual(['best', '1280p', '640p']);
    expect(m.qualities[1]?.label).toBe('720×1280');
    expect(m.info.title).toContain('Vídeo de Teste');
  });
  it('conteúdo privado', async () => expect(await failCode(client().extract(tt('privateuser'), tiktok))).toBe('CONTENT_PRIVATE'));
  it('conteúdo indisponível', async () => expect(await failCode(client().extract(tt('gone'), tiktok))).toBe('CONTENT_UNAVAILABLE'));
  it('falha de extração genérica', async () => expect(await failCode(client().extract(tt('brokenext'), tiktok))).toBe('EXTRACTION_FAILED'));
  it('instagram exige login', async () => {
    const stub = path.join(dir, 'stub-login');
    fs.writeFileSync(stub, '#!/bin/bash\necho "ERROR: [Instagram] login required to view this" >&2\nexit 1\n', { mode: 0o755 });
    expect(await failCode(client({ binary: stub }).extract('https://www.instagram.com/reel/Cabc123xyz/', instagram))).toBe('LOGIN_REQUIRED');
  });
  it('timeout', async () => expect(await failCode(client({ analyzeTimeoutMs: 300 }).extract(tt('slowinfo'), tiktok))).toBe('TIMEOUT'));
  it('duração acima do limite', async () => expect(await failCode(client().extract(tt('longvideo'), tiktok))).toBe('DURATION_TOO_LONG'));
  it('binário ausente vira erro interno (não vaza o caminho)', async () => {
    expect(await failCode(client({ binary: '/nao/existe/yt-dlp' }).extract(tt('x'), tiktok))).toBe('INTERNAL');
  });
});

describe('YtdlpClient.download', () => {
  const run = (user: string, over = {}, signal?: AbortSignal, onProgress?: (p: number) => void) => {
    const out = fs.mkdtempSync(path.join(dir, 'out-'));
    return client(over).download({ url: tt(user), quality: '720p', outDir: out, resolver: tiktok, signal, onProgress }).then((f) => ({ f, out }));
  };
  it('baixa e reporta progresso', async () => {
    const seen: number[] = [];
    const { f } = await run('someone', {}, undefined, (p) => seen.push(p));
    expect(path.basename(f)).toBe('source.mp4');
    expect(fs.statSync(f).size).toBeGreaterThan(1000);
    expect(seen).toContain(50);
  });
  it('limite de tamanho', async () => expect(await failCode(run('hugefile'))).toBe('FILE_TOO_LARGE'));
  it('timeout', async () => expect(await failCode(run('slowdl', { downloadTimeoutMs: 400 }))).toBe('TIMEOUT'));
  it('cancelamento por AbortSignal', async () => {
    const ctrl = new AbortController();
    const p = run('slowdl', {}, ctrl.signal);
    setTimeout(() => ctrl.abort(), 300);
    expect(await failCode(p)).toBe('JOB_CANCELED');
  });
  it('qualidade inválida é recusada antes de executar', async () => {
    const out = fs.mkdtempSync(path.join(dir, 'out-'));
    expect(await failCode(client().download({ url: tt('x'), quality: '$(reboot)', outDir: out, resolver: tiktok }))).toBe('INVALID_QUALITY');
  });
});

describe('compatibilidade com o yt-dlp real', () => {
  it('os argumentos são aceitos pelo yt-dlp instalado (sem rede, falha só na extração)', async () => {
    let real: string | undefined;
    try { real = (await new YtdlpClient({ binary: 'yt-dlp', analyzeTimeoutMs: 20000, downloadTimeoutMs: 20000, maxFileSizeBytes: 1e8, maxDurationSeconds: 600 }).version()); } catch { /* não instalado */ }
    if (!real) return;
    const out = fs.mkdtempSync(path.join(dir, 'real-'));
    const r = await safeExec('yt-dlp', [
      '--ignore-config', '--no-warnings', '--no-playlist', '--no-cache-dir', '--socket-timeout', '5',
      '-f', formatSelector('720p'), '--merge-output-format', 'mp4', '--max-filesize', '1000000',
      '--match-filter', 'duration <=? 600', '--retries', '1', '--newline', '--no-part', '--no-mtime',
      '-o', path.join(out, 'source.%(ext)s'), '--', 'https://www.tiktok.com/@a/video/1234567890123',
    ], { timeoutMs: 60000 });
    expect(r.stderr).not.toMatch(/no such option|unrecognized arguments|Usage:/i);
  });
});
