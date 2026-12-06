import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEVICE, createStack, tt } from './helpers/stack';
import { waitFor } from './helpers/media';

const stacks: Array<{ dispose: () => Promise<void> }> = [];
afterEach(async () => { await Promise.all(stacks.splice(0).map((s) => s.dispose())); });

async function completedJob(fileTtlMs = 3_600_000) {
  const s = await createStack({ fileTtlMs });
  stacks.push(s);
  const a = await s.analysis.analyze(tt('someone'), DEVICE);
  const job = await s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality: 'best', deviceId: DEVICE });
  s.runner.start();
  await waitFor(async () => (await s.jobs.get(job.id, DEVICE)).status === 'completed');
  await s.runner.stop(100);
  return { s, job };
}

describe('expiração e limpeza', () => {
  it('arquivos expirados são apagados e o job vira "expired"', async () => {
    const { s, job } = await completedJob();
    const dir = path.join(s.storageRoot, 'files', job.id);
    expect(fs.existsSync(dir)).toBe(true);
    // antes do prazo: nada acontece
    expect((await s.cleanup.runOnce()).expired).toBe(0);
    expect(fs.existsSync(dir)).toBe(true);
    // depois do prazo
    const r = await s.cleanup.runOnce(new Date(Date.now() + 2 * 3_600_000));
    expect(r.expired).toBe(1);
    expect(fs.existsSync(dir)).toBe(false);
    const v = await s.jobs.get(job.id, DEVICE);
    expect(v.status).toBe('expired');
    expect(v.file).toBeUndefined();
    expect(v.error?.code).toBe('FILE_EXPIRED');
  });
  it('jobs travados em "processing" (worker morreu) são marcados como falha', async () => {
    const s = await createStack();
    stacks.push(s);
    const a = await s.analysis.analyze(tt('someone'), DEVICE);
    const job = await s.jobs.create({ analysisId: a.analysisId, format: 'mp4', quality: 'best', deviceId: DEVICE });
    await s.repo.claimNext('dead-worker');
    s.repo.jobs.get(job.id)!.heartbeatAt = new Date(Date.now() - 10 * 60_000);
    expect((await s.cleanup.runOnce()).stale).toBe(1);
    expect((await s.jobs.get(job.id, DEVICE)).error?.code).toBe('TIMEOUT');
  });
  it('pastas órfãs no disco (sem job conhecido) são removidas após o prazo mínimo', async () => {
    const s = await createStack();
    stacks.push(s);
    const orphan = path.join(s.storageRoot, 'tmp', '11111111-2222-3333-4444-555555555555');
    fs.mkdirSync(orphan, { recursive: true });
    fs.writeFileSync(path.join(orphan, 'source.mp4'), 'x');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(orphan, old, old);
    const fresh = path.join(s.storageRoot, 'tmp', '99999999-2222-3333-4444-555555555555');
    fs.mkdirSync(fresh);
    const r = await s.cleanup.runOnce();
    expect(r.orphans).toBe(1);
    expect(fs.existsSync(orphan)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
  });
  it('não apaga arquivos de jobs ainda válidos', async () => {
    const { s, job } = await completedJob();
    const dir = path.join(s.storageRoot, 'files', job.id);
    const old = new Date(Date.now() - 3_600_000);
    fs.utimesSync(dir, old, old);
    await s.cleanup.runOnce();
    expect(fs.existsSync(dir)).toBe(true);
  });
});
