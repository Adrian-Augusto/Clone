import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env';
import { isInside } from '../src/utils/sanitize';
import { safeExec } from '../src/utils/safeExec';
import { Semaphore } from '../src/utils/semaphore';

describe('configuração', () => {
  it('exige segredo forte para URLs temporárias', () => {
    expect(() => parseEnv({})).toThrow(/FILE_URL_SECRET/);
    expect(() => parseEnv({ FILE_URL_SECRET: 'curto' })).toThrow();
    expect(parseEnv({ FILE_URL_SECRET: 'x'.repeat(32) }).MAX_CONCURRENT_JOBS).toBe(2);
  });
  it('S3 exige bucket e região', () => {
    expect(() => parseEnv({ FILE_URL_SECRET: 'x'.repeat(32), STORAGE_DRIVER: 's3' })).toThrow(/S3_BUCKET/);
  });
});

describe('safeExec', () => {
  it('não interpreta entrada como shell', async () => {
    const r = await safeExec('echo', ['a; echo INJETADO $(whoami) `id`'], { timeoutMs: 5000 });
    expect(r.stdout.trim()).toBe('a; echo INJETADO $(whoami) `id`');
  });
  it('aplica timeout e mata o processo', async () => {
    await expect(safeExec('sleep', ['10'], { timeoutMs: 200 })).rejects.toThrow(/Tempo esgotado/);
  });
  it('limita a saída guardada em memória', async () => {
    await expect(safeExec('yes', [], { timeoutMs: 5000, maxStdoutBytes: 10_000 })).rejects.toThrow(/limite/);
  });
});

describe('Semaphore', () => {
  it('respeita o máximo', () => {
    const s = new Semaphore(2);
    expect([s.tryAcquire(), s.tryAcquire(), s.tryAcquire()]).toEqual([true, true, false]);
    s.release();
    expect(s.tryAcquire()).toBe(true);
  });
  it('isInside', () => expect(isInside('/a', '/a/b')).toBe(true));
});
