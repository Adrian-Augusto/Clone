import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LocalStorage } from '../src/storage/local';
import { tmpDir } from './helpers/media';

const root = tmpDir();
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('LocalStorage', () => {
  it('recusa chaves com path traversal e nomes fora do padrão', async () => {
    const st = new LocalStorage(root);
    await st.init();
    for (const key of ['../x', 'abc/../../etc/passwd', '/etc/passwd', 'a/b/c', 'id12345678/..', 'id12345678/a b']) {
      await expect(st.exists(key)).resolves.toBe(false); // resolveKey lança → exists captura
      await expect(st.read(key)).rejects.toBeDefined();
    }
    await expect(st.workDir('../escape')).rejects.toBeDefined();
  });
  it('grava, lê com Range e apaga', async () => {
    const st = new LocalStorage(root);
    await st.init();
    const src = path.join(root, 'in.bin');
    fs.writeFileSync(src, Buffer.from('0123456789'));
    await st.put('job-12345678/video.mp4', src, 'video/mp4');
    expect(fs.existsSync(src)).toBe(false);
    const part = await st.read('job-12345678/video.mp4', { start: 2, end: 5 });
    const chunks: Buffer[] = [];
    for await (const c of part.stream) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('2345');
    await st.delete('job-12345678/video.mp4');
    expect(await st.exists('job-12345678/video.mp4')).toBe(false);
  });
  it('workDir é privado (0700)', async () => {
    const st = new LocalStorage(root);
    await st.init();
    const d = await st.workDir('job-abcdef12');
    if (process.platform !== 'win32') expect(fs.statSync(d).mode & 0o077).toBe(0);
  });
});
