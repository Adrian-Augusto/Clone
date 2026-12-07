import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { PgRepository } from '../src/services/pgRepository';
import type { AnalysisRecord, JobRecord } from '../src/services/repository';
import { tmpDir } from './helpers/media';

/**
 * Teste de integração com um PostgreSQL real (embedded-postgres).
 * O PostgreSQL não roda como root; nesse caso o teste é ignorado (rode como usuário comum ou use o Docker).
 */
const canRun = process.platform !== 'win32' && process.getuid?.() !== 0;
const d = canRun ? describe : describe.skip;

let server: { stop(): Promise<void> } | undefined;
let repo: PgRepository;
let pool: Pool;
const dataDir = tmpDir('vd-pg-');
const DEVICE = 'device-aaaaaaaaaaaaaaaa';

function analysis(over: Partial<AnalysisRecord> = {}): AnalysisRecord {
  return {
    id: crypto.randomUUID(), deviceId: DEVICE, platform: 'tiktok', contentId: '123', canonicalUrl: 'https://www.tiktok.com/@a/video/123',
    available: true, info: { title: 't', durationSeconds: 3 }, qualities: [{ id: 'best', label: 'Melhor' }], formats: ['mp4'],
    createdAt: new Date(), expiresAt: new Date(Date.now() + 600_000), ...over,
  };
}
function job(a: AnalysisRecord, over: Partial<JobRecord> = {}): JobRecord {
  return {
    id: crypto.randomUUID(), analysisId: a.id, deviceId: DEVICE, platform: 'tiktok', canonicalUrl: a.canonicalUrl, format: 'mp4',
    quality: 'best', dedupeKey: crypto.randomUUID(), status: 'queued', progress: 0, cancelRequested: false, createdAt: new Date(), ...over,
  };
}

beforeAll(async () => {
  if (!canRun) return;
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const pg = new EmbeddedPostgres({ databaseDir: path.join(dataDir, 'data'), user: 'postgres', password: 'pw', port: 54000 + Math.floor(Math.random() * 900), persistent: false });
  await pg.initialise();
  await pg.start();
  server = pg;
  const port = (pg as unknown as { options: { port: number } }).options?.port;
  pool = new Pool({ connectionString: `postgres://postgres:pw@localhost:${port}/postgres` });
  for (const f of ['001_init.sql', '002_accounts.sql']) {
    await pool.query(fs.readFileSync(path.resolve(__dirname, '../migrations', f), 'utf8'));
  }
  repo = new PgRepository(pool);
}, 120_000);

afterAll(async () => {
  await pool?.end().catch(() => undefined);
  await server?.stop().catch(() => undefined);
  fs.rmSync(dataDir, { recursive: true, force: true });
}, 60_000);

d('PgRepository (PostgreSQL real)', () => {
  it('ping, inserção e leitura de análise (JSONB)', async () => {
    await repo.ping();
    const a = analysis();
    await repo.insertAnalysis(a);
    const got = await repo.getAnalysis(a.id);
    expect(got).toMatchObject({ id: a.id, available: true, info: { title: 't', durationSeconds: 3 }, qualities: [{ id: 'best' }], formats: ['mp4'] });
    expect(await repo.findRecentAvailableAnalysis(a.canonicalUrl, new Date(Date.now() - 60_000))).toBeDefined();
  });

  it('dedupe: índice único parcial devolve o job existente e libera após falha', async () => {
    const a = analysis(); await repo.insertAnalysis(a);
    const key = crypto.randomUUID();
    const first = await repo.insertJobOrGetExisting(job(a, { dedupeKey: key }));
    const second = await repo.insertJobOrGetExisting(job(a, { dedupeKey: key }));
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    await repo.failJob(first.job.id, 'EXTRACTION_FAILED', new Date(Date.now() + 1000));
    const third = await repo.insertJobOrGetExisting(job(a, { dedupeKey: key }));
    expect(third.created).toBe(true);
  });

  it('claimNext com SKIP LOCKED: claims paralelos nunca repetem o mesmo job', async () => {
    const a = analysis(); await repo.insertAnalysis(a);
    const ids = new Set<string>();
    for (let i = 0; i < 6; i++) ids.add((await repo.insertJobOrGetExisting(job(a))).job.id);
    const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => repo.claimNext(`w${i}`)));
    const claimed = claims.filter(Boolean).map((j) => j!.id);
    expect(new Set(claimed).size).toBe(claimed.length);
    expect(claimed.length).toBeGreaterThanOrEqual(6);
    for (const id of ids) expect(claimed).toContain(id);
  });

  it('ciclo: progresso, conclusão, expiração e purge', async () => {
    const a = analysis(); await repo.insertAnalysis(a);
    const { job: j } = await repo.insertJobOrGetExisting(job(a));
    const c = await repo.claimNext('w');
    // outros testes podem ter deixado jobs na fila; garante o nosso
    const mine = c?.id === j.id ? c : (await repo.getJob(j.id))!;
    if (mine.status === 'queued') await pool.query(`UPDATE jobs SET status='processing' WHERE id=$1`, [j.id]);
    await repo.updateProgress(j.id, 40, 'downloading');
    await repo.updateProgress(j.id, 10, 'downloading'); // não regride
    expect((await repo.getJob(j.id))!.progress).toBe(40);
    await repo.completeJob(j.id, {
      fileName: 'v.mp4', fileKey: `${j.id}/video.mp4`, fileSize: 1234, thumbnailKey: `${j.id}/thumb.jpg`,
      durationSeconds: 2.5, width: 320, height: 240, videoCodec: 'h264', expiresAt: new Date(Date.now() - 1000),
    });
    const done = (await repo.getJob(j.id))!;
    expect(done).toMatchObject({ status: 'completed', progress: 100, fileSize: 1234, width: 320, videoCodec: 'h264' });
    const expired = await repo.listExpiredJobs(new Date(), 100);
    expect(expired.map((x) => x.id)).toContain(j.id);
    await repo.markExpired(j.id);
    expect((await repo.getJob(j.id))).toMatchObject({ status: 'expired' });
    expect((await repo.getJob(j.id))!.fileKey).toBeUndefined();
    expect(await repo.purgeJobsFinishedBefore(new Date(Date.now() + 1000))).toBeGreaterThanOrEqual(1);
    expect(await repo.getJob(j.id)).toBeUndefined();
  });

  it('cancelamento: fila → canceled direto; processing → cancel_requested e não conclui', async () => {
    const a = analysis(); await repo.insertAnalysis(a);
    const q = (await repo.insertJobOrGetExisting(job(a))).job;
    const r1 = await repo.requestCancel(q.id, new Date(Date.now() + 1000));
    expect(r1!.status).toBe('canceled');

    const p = (await repo.insertJobOrGetExisting(job(a))).job;
    await pool.query(`UPDATE jobs SET status='processing', heartbeat_at=now() WHERE id=$1`, [p.id]);
    const r2 = await repo.requestCancel(p.id, new Date(Date.now() + 1000));
    expect(r2).toMatchObject({ status: 'processing', cancelRequested: true });
    expect(await repo.cancelRequestedAmong([p.id, q.id, crypto.randomUUID()])).toEqual(expect.arrayContaining([p.id]));
    await repo.completeJob(p.id, { fileName: 'x.mp4', fileKey: 'k/x', fileSize: 1, durationSeconds: 1, width: 1, height: 1, videoCodec: 'h264', expiresAt: new Date() });
    expect((await repo.getJob(p.id))!.status).toBe('processing'); // não conclui após cancelamento
    await repo.markCanceled(p.id, new Date(Date.now() + 1000));
    expect((await repo.getJob(p.id))!.status).toBe('canceled');
  });

  it('jobs travados são marcados como TIMEOUT; contagens por dispositivo', async () => {
    const a = analysis(); await repo.insertAnalysis(a);
    const dev = 'device-cccccccccccccccc';
    const j = (await repo.insertJobOrGetExisting(job(a, { deviceId: dev }))).job;
    expect(await repo.countActiveByDevice(dev)).toBe(1);
    await pool.query(`UPDATE jobs SET status='processing', heartbeat_at=now() - interval '1 hour' WHERE id=$1`, [j.id]);
    expect(await repo.failStale(new Date(Date.now() - 60_000), new Date(Date.now() + 1000))).toBeGreaterThanOrEqual(1);
    expect((await repo.getJob(j.id))).toMatchObject({ status: 'failed', errorCode: 'TIMEOUT' });
    expect(await repo.countActiveByDevice(dev)).toBe(0);
    expect((await repo.listJobsByDevice(dev, 10)).length).toBe(1);
  });

  it('análises expiradas só são removidas quando não têm jobs', async () => {
    const old = analysis({ expiresAt: new Date(Date.now() - 1000) });
    const withJob = analysis({ expiresAt: new Date(Date.now() - 1000) });
    await repo.insertAnalysis(old); await repo.insertAnalysis(withJob);
    await repo.insertJobOrGetExisting(job(withJob));
    await repo.deleteExpiredAnalyses(new Date());
    expect(await repo.getAnalysis(old.id)).toBeUndefined();
    expect(await repo.getAnalysis(withJob.id)).toBeDefined();
  });

  it('contas: e-mail único sem diferenciar maiúsculas, billing e busca por assinatura', async () => {
    const u = { id: crypto.randomUUID(), email: 'Ana@Exemplo.com', passwordHash: 'scrypt$x', plan: 'free' as const, createdAt: new Date() };
    expect(await repo.createUser(u)).toMatchObject({ id: u.id, plan: 'free' });
    expect(await repo.createUser({ ...u, id: crypto.randomUUID(), email: 'ana@exemplo.COM' })).toBeUndefined();
    expect((await repo.getUserByEmail('ANA@exemplo.com'))?.id).toBe(u.id);
    await repo.setUserPreapproval(u.id, 'pre-1');
    expect((await repo.getUserByPreapproval('pre-1'))?.id).toBe(u.id);
    const until = new Date(Date.now() + 86_400_000);
    await repo.setUserBilling(u.id, { plan: 'pro', proUntil: until, mpStatus: 'authorized' });
    const got = await repo.getUserById(u.id);
    expect(got).toMatchObject({ plan: 'pro', mpStatus: 'authorized' });
    expect(got?.proUntil?.getTime()).toBe(until.getTime());
    await repo.setUserBilling(u.id, { plan: 'free' });
    expect((await repo.getUserById(u.id))?.mpStatus).toBe('authorized');
    expect((await repo.getUserById(u.id))?.proUntil).toBeUndefined();
  });

  it('sessões: criar, ler, apagar, apagar todas menos uma, expirar', async () => {
    const userId = crypto.randomUUID();
    await repo.createUser({ id: userId, email: `s-${userId}@x.com`, passwordHash: 'h', plan: 'free', createdAt: new Date() });
    const mk = (h: string, ms: number) => ({ tokenHash: h, userId, createdAt: new Date(), expiresAt: new Date(Date.now() + ms) });
    await repo.insertSession(mk('h1', 60_000));
    await repo.insertSession(mk('h2', 60_000));
    await repo.insertSession(mk('h3', -1000));
    expect((await repo.getSession('h1'))?.userId).toBe(userId);
    expect(await repo.deleteExpiredSessions(new Date())).toBe(1);
    expect(await repo.deleteUserSessions(userId, 'h1')).toBe(1);
    expect(await repo.getSession('h2')).toBeUndefined();
    expect(await repo.getSession('h1')).toBeDefined();
    await repo.deleteSession('h1');
    expect(await repo.getSession('h1')).toBeUndefined();
    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  });

  it('cota: conta jobs do dia e devolve a cota quando falha ou cancela', async () => {
    const owner = `acct-${crypto.randomUUID()}`;
    const since = new Date(Date.now() - 3600_000);
    const mk = async () => {
      const a = analysis({ deviceId: owner });
      await repo.insertAnalysis(a);
      return (await repo.insertJobOrGetExisting(job(a, { deviceId: owner }))).job;
    };
    const j1 = await mk();
    const j2 = await mk();
    const j3 = await mk();
    const j4 = await mk();
    expect(await repo.countQuotaUsed(owner, since)).toBe(4);
    await repo.failJob(j1.id, 'EXTRACTION_FAILED', new Date(Date.now() + 60_000));
    await repo.markCanceled(j2.id, new Date(Date.now() + 60_000));
    expect(await repo.countQuotaUsed(owner, since)).toBe(2);
    await repo.requestCancel(j3.id, new Date(Date.now() + 60_000)); // ainda na fila: cancela e devolve
    expect(await repo.countQuotaUsed(owner, since)).toBe(1);
    expect(await repo.countQuotaUsed(owner, new Date(Date.now() + 1000))).toBe(0);
    expect((await repo.getJob(j4.id))?.status).toBe('queued');
  });
});
