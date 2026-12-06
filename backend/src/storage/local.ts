import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isInside } from '../utils/sanitize';
import { Errors } from '../utils/errors';
import type { ReadResult, StorageProvider, StoredObject } from './types';

const KEY_RE = /^[A-Za-z0-9-]{8,64}\/[A-Za-z0-9._-]{1,64}$/;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;

export class LocalStorage implements StorageProvider {
  readonly driver = 'local' as const;
  private readonly filesRoot: string;
  private readonly tmpRoot: string;

  constructor(root: string) {
    const abs = path.resolve(root);
    this.filesRoot = path.join(abs, 'files');
    this.tmpRoot = path.join(abs, 'tmp');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.filesRoot, { recursive: true, mode: 0o750 });
    await fs.mkdir(this.tmpRoot, { recursive: true, mode: 0o750 });
  }

  private resolveKey(key: string): string {
    if (!KEY_RE.test(key)) throw Errors.internal(`chave de armazenamento inválida: ${key}`);
    const full = path.join(this.filesRoot, key);
    if (!isInside(this.filesRoot, full)) throw Errors.internal('path traversal bloqueado');
    return full;
  }

  async put(key: string, localPath: string, _contentType?: string): Promise<StoredObject> {
    const dest = this.resolveKey(key);
    await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o750 });
    try {
      await fs.rename(localPath, dest);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
      await fs.copyFile(localPath, dest);
      await fs.rm(localPath, { force: true });
    }
    const st = await fs.stat(dest);
    return { sizeBytes: st.size };
  }

  async exists(key: string): Promise<boolean> {
    try {
      await fs.access(this.resolveKey(key));
      return true;
    } catch {
      return false;
    }
  }

  async read(key: string, range?: { start: number; end?: number }): Promise<ReadResult> {
    const full = this.resolveKey(key);
    let st;
    try {
      st = await fs.stat(full);
    } catch {
      throw Errors.fileExpired();
    }
    const start = range?.start ?? 0;
    const end = Math.min(range?.end ?? st.size - 1, st.size - 1);
    if (start > end || start < 0) throw new RangeError('intervalo inválido');
    return { stream: createReadStream(full, { start, end }), sizeBytes: st.size, start, end };
  }

  async temporaryUrl(): Promise<undefined> {
    return undefined;
  }

  async delete(key: string): Promise<void> {
    const full = this.resolveKey(key);
    await fs.rm(full, { force: true });
    // remove a pasta do job se ficou vazia
    await fs.rmdir(path.dirname(full)).catch(() => undefined);
  }

  async workDir(jobId: string): Promise<string> {
    if (!ID_RE.test(jobId)) throw Errors.internal('jobId inválido');
    const dir = path.join(this.tmpRoot, jobId);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  async removeWorkDir(jobId: string): Promise<void> {
    if (!ID_RE.test(jobId)) return;
    await fs.rm(path.join(this.tmpRoot, jobId), { recursive: true, force: true });
  }

  async sweepOrphans(olderThanMs: number, keep: (id: string) => boolean): Promise<number> {
    let removed = 0;
    const cutoff = Date.now() - olderThanMs;
    for (const root of [this.tmpRoot, this.filesRoot]) {
      let entries: string[] = [];
      try {
        entries = await fs.readdir(root);
      } catch {
        continue;
      }
      for (const id of entries) {
        const full = path.join(root, id);
        try {
          const st = await fs.stat(full);
          if (st.mtimeMs < cutoff && !keep(id)) {
            await fs.rm(full, { recursive: true, force: true });
            removed++;
          }
        } catch {
          /* removido por outro processo */
        }
      }
    }
    return removed;
  }

  /** Espaço livre do volume, em bytes (undefined se não suportado). */
  async freeBytes(): Promise<number | undefined> {
    try {
      const s = await fs.statfs(this.filesRoot);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      return undefined;
    }
  }
}
