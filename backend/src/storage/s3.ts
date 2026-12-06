import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Errors } from '../utils/errors';
import { LocalStorage } from './local';
import type { ReadResult, StorageProvider, StoredObject } from './types';

/**
 * Armazenamento em S3. O processamento continua em disco local temporário (LocalStorage);
 * só o resultado final vai para o bucket, e o app recebe uma URL pré-assinada de curta duração.
 */
export class S3Storage implements StorageProvider {
  readonly driver = 's3' as const;
  private readonly client: S3Client;

  constructor(
    private readonly bucket: string,
    region: string,
    private readonly prefix: string,
    private readonly scratch: LocalStorage,
  ) {
    this.client = new S3Client({ region });
  }

  private k(key: string): string {
    return `${this.prefix}${key}`;
  }

  async put(key: string, localPath: string, contentType: string): Promise<StoredObject> {
    const st = await fs.stat(localPath);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.k(key),
        Body: createReadStream(localPath),
        ContentLength: st.size,
        ContentType: contentType,
        ServerSideEncryption: 'AES256',
      }),
    );
    await fs.rm(localPath, { force: true });
    return { sizeBytes: st.size };
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: this.k(key) }));
      return true;
    } catch {
      return false;
    }
  }

  async read(): Promise<ReadResult> {
    // O driver S3 entrega por URL pré-assinada; nunca faz proxy do arquivo pela API.
    throw Errors.internal('read() não é usado com S3');
  }

  async temporaryUrl(key: string, ttlSeconds: number, downloadName: string, contentType: string): Promise<string> {
    const safeName = path.basename(downloadName).replace(/"/g, '');
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: this.k(key),
        ResponseContentDisposition: `attachment; filename="${safeName}"`,
        ResponseContentType: contentType,
      }),
      { expiresIn: ttlSeconds },
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.k(key) }));
  }

  workDir(jobId: string): Promise<string> {
    return this.scratch.workDir(jobId);
  }
  removeWorkDir(jobId: string): Promise<void> {
    return this.scratch.removeWorkDir(jobId);
  }
  sweepOrphans(olderThanMs: number, keep: (id: string) => boolean): Promise<number> {
    return this.scratch.sweepOrphans(olderThanMs, keep);
  }
}
