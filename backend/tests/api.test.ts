import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { signFileUrl } from '../src/utils/signing';
import { DEVICE, OTHER_DEVICE, SECRET, createStack, tt } from './helpers/stack';
import { waitFor } from './helpers/media';

const stacks: Array<{ dispose: () => Promise<void> }> = [];
afterEach(async () => { await Promise.all(stacks.splice(0).map((s) => s.dispose())); });
const make = async (o = {}) => { const s = await createStack(o); stacks.push(s); return s; };
const H = { 'x-device-id': DEVICE };

describe('validação e erros', () => {
  it('exige x-device-id', async () => {
    const s = await make();
    const r = await request(s.app).post('/api/v1/media/analyze').send({ url: tt('a') });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });
  it('rejeita corpo inválido, campos extras e JSON quebrado', async () => {
    const s = await make();
    expect((await request(s.app).post('/api/v1/media/analyze').set(H).send({})).status).toBe(400);
    expect((await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: tt('a'), extra: 1 })).status).toBe(400);
    expect((await request(s.app).post('/api/v1/media/analyze').set(H).set('content-type', 'application/json').send('{broken')).status).toBe(400);
    expect((await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: 'x'.repeat(3000) })).status).toBe(400);
    expect((await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: 'x'.repeat(5000) })).status).toBe(413);
    expect((await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: 123 })).status).toBe(400);
  });
  it('link inválido / domínio não permitido / SSRF', async () => {
    const s = await make();
    const post = (url: string) => request(s.app).post('/api/v1/media/analyze').set(H).send({ url });
    expect((await post('isto não é um link')).body.error.code).toBe('INVALID_URL');
    expect((await post('https://example.com/video')).body.error.code).toBe('UNSUPPORTED_PLATFORM');
    for (const u of ['http://127.0.0.1:3000/health', 'http://169.254.169.254/latest/meta-data/', 'http://localhost/x', 'file:///etc/passwd']) {
      const r = await post(u);
      expect(r.status).toBe(400);
      expect(['BLOCKED_URL', 'UNSUPPORTED_PLATFORM', 'INVALID_URL']).toContain(r.body.error.code);
    }
  });
  it('payload de download inválido', async () => {
    const s = await make();
    const post = (b: object) => request(s.app).post('/api/v1/media/download').set(H).send(b);
    expect((await post({ analysisId: 'nope', format: 'mp4', quality: 'best' })).status).toBe(400);
    expect((await post({ analysisId: crypto.randomUUID(), format: 'exe', quality: 'best' })).status).toBe(400);
    expect((await post({ analysisId: crypto.randomUUID(), format: 'mp4', quality: '720p; rm -rf /' })).status).toBe(400);
    expect((await post({ analysisId: crypto.randomUUID(), format: 'mp4', quality: 'best' })).body.error.code).toBe('ANALYSIS_NOT_FOUND');
  });
  it('id de job inválido e rota inexistente', async () => {
    const s = await make();
    expect((await request(s.app).get('/api/v1/media/jobs/abc').set(H)).status).toBe(400);
    expect((await request(s.app).get(`/api/v1/media/jobs/${crypto.randomUUID()}`).set(H)).status).toBe(404);
    expect((await request(s.app).get('/nada')).status).toBe(404);
  });
  it('erro de extração não vaza detalhes técnicos', async () => {
    const s = await make();
    const r = await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: tt('brokenext') });
    expect(r.status).toBe(502);
    expect(JSON.stringify(r.body)).not.toMatch(/exploded|yt-dlp|extractor|stack/i);
    expect(r.body.error.message).toMatch(/tente novamente/i);
  });
});

describe('rate limiting', () => {
  it('limita análises por janela', async () => {
    const s = await make({ rateLimit: { max: 100, analyze: 3, download: 100 } });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: tt('someone') })).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    const r = await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: tt('someone') });
    expect(r.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('fluxo completo pela API', () => {
  it('analisar → baixar → acompanhar → baixar arquivo (Range) → excluir', async () => {
    const s = await make();
    s.runner.start();

    const an = await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: tt('someone') });
    expect(an.status).toBe(200);
    expect(an.body).toMatchObject({ available: true, platform: 'tiktok' });

    const dl = await request(s.app).post('/api/v1/media/download').set(H).send({ analysisId: an.body.analysisId, format: 'mp4', quality: 'best' });
    expect(dl.status).toBe(202);
    const id = dl.body.id as string;

    // outro dispositivo não enxerga
    expect((await request(s.app).get(`/api/v1/media/jobs/${id}`).set({ 'x-device-id': OTHER_DEVICE })).status).toBe(404);

    let job: { status: string; file?: { downloadUrl: string; thumbnailUrl: string; sizeBytes: number } } = dl.body;
    await waitFor(async () => {
      job = (await request(s.app).get(`/api/v1/media/jobs/${id}`).set(H)).body;
      return job.status === 'completed';
    });
    const url = new URL(job.file!.downloadUrl);
    const path = url.pathname + url.search;

    // arquivo completo
    const full = await request(s.app).get(path).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(full.status).toBe(200);
    expect(full.headers['content-type']).toBe('video/mp4');
    expect(full.headers['content-disposition']).toMatch(/^attachment; filename="[A-Za-z0-9 ._-]+\.mp4"/);
    expect(full.headers['x-content-type-options']).toBe('nosniff');
    const body = full.body as Buffer;
    expect(body.length).toBe(job.file!.sizeBytes);
    expect(body.subarray(4, 8).toString()).toBe('ftyp');

    // Range (retomada)
    const part = await request(s.app).get(path).set('Range', 'bytes=0-99').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 0-99/${body.length}`);
    expect((part.body as Buffer).length).toBe(100);
    expect((await request(s.app).get(path).set('Range', `bytes=${body.length + 10}-`)).status).toBe(416);
    expect((await request(s.app).get(path).set('Range', 'bytes=abc')).status).toBe(416);

    // miniatura
    const tu = new URL(job.file!.thumbnailUrl);
    const th = await request(s.app).get(tu.pathname + tu.search);
    expect(th.status).toBe(200);
    expect(th.headers['content-type']).toBe('image/jpeg');

    // assinatura adulterada / trocada
    expect((await request(s.app).get(path.replace(/sig=.{5}/, 'sig=AAAAA'))).status).toBe(403);
    expect((await request(s.app).get(`/api/v1/media/jobs/${id}/file`)).status).toBe(400);
    const wrongKind = signFileUrl({ secret: SECRET, baseUrl: 'http://x', jobId: id, kind: 'thumb', ttlSeconds: 60 }).url.replace('/thumbnail', '/file');
    expect((await request(s.app).get(new URL(wrongKind).pathname + new URL(wrongKind).search)).status).toBe(403);
    const expired = signFileUrl({ secret: SECRET, baseUrl: 'http://x', jobId: id, kind: 'file', ttlSeconds: 60, now: Date.now() - 3_600_000 }).url;
    expect((await request(s.app).get(new URL(expired).pathname + new URL(expired).search)).status).toBe(403);

    // duplicado
    const dup = await request(s.app).post('/api/v1/media/download').set(H).send({ analysisId: an.body.analysisId, format: 'mp4', quality: 'best' });
    expect(dup.status).toBe(200);
    expect(dup.body.id).toBe(id);

    // histórico do dispositivo
    const list = await request(s.app).get('/api/v1/media/jobs').set(H);
    expect(list.body.jobs.map((j: { id: string }) => j.id)).toContain(id);

    // exclusão
    const del = await request(s.app).delete(`/api/v1/media/jobs/${id}`).set(H);
    expect(del.status).toBe(200);
    expect(del.body.status).toBe('expired');
    expect((await request(s.app).get(path)).status).toBe(410);
  });

  it('arquivo de job ainda em andamento retorna 409 com link válido', async () => {
    const s = await make();
    const an = await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: tt('someone') });
    const dl = await request(s.app).post('/api/v1/media/download').set(H).send({ analysisId: an.body.analysisId, format: 'mp4', quality: 'best' });
    const u = signFileUrl({ secret: SECRET, baseUrl: 'http://x', jobId: dl.body.id, kind: 'file', ttlSeconds: 60 }).url;
    const r = await request(s.app).get(new URL(u).pathname + new URL(u).search);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('JOB_NOT_READY');
  });

  it('cancelamento via DELETE em job na fila', async () => {
    const s = await make();
    const an = await request(s.app).post('/api/v1/media/analyze').set(H).send({ url: tt('someone') });
    const dl = await request(s.app).post('/api/v1/media/download').set(H).send({ analysisId: an.body.analysisId, format: 'mp4', quality: 'best' });
    const del = await request(s.app).delete(`/api/v1/media/jobs/${dl.body.id}`).set(H);
    expect(del.status).toBe(202);
    expect(del.body.status).toBe('canceled');
    expect(del.body.error.code).toBe('JOB_CANCELED');
  });
});

describe('saúde e métricas', () => {
  it('liveness e readiness', async () => {
    const s = await make();
    expect((await request(s.app).get('/health')).body).toEqual({ status: 'ok' });
    expect((await request(s.app).get('/health/ready')).body).toEqual({ status: 'ready' });
  });
  it('métricas exigem token', async () => {
    const s = await make();
    expect((await request(s.app).get('/health/metrics')).status).toBe(404);
    const r = await request(s.app).get('/health/metrics').set('x-metrics-token', 'metrics-token');
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty('cpu');
    expect(r.body).toHaveProperty('memory');
    expect(r.body).toHaveProperty('disk');
    expect(r.body.queue).toHaveProperty('queued');
  });
  it('cabeçalhos de segurança', async () => {
    const s = await make();
    const r = await request(s.app).get('/health');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });
});
