import type { Readable } from 'node:stream';

export interface StoredObject {
  sizeBytes: number;
}

export interface ReadResult {
  stream: Readable;
  sizeBytes: number;
  start: number;
  end: number;
}

export interface StorageProvider {
  readonly driver: 'local' | 's3';
  /** Move/envia o arquivo local para o armazenamento. */
  put(key: string, localPath: string, contentType: string): Promise<StoredObject>;
  exists(key: string): Promise<boolean>;
  /** Leitura em streaming (com suporte a Range). Só para driver local. */
  read(key: string, range?: { start: number; end?: number }): Promise<ReadResult>;
  /** URL temporária direta do provedor, quando suportado (S3). Retorna undefined no driver local. */
  temporaryUrl(key: string, ttlSeconds: number, downloadName: string, contentType: string): Promise<string | undefined>;
  delete(key: string): Promise<void>;
  /** Pasta de trabalho isolada por job (sempre local). */
  workDir(jobId: string): Promise<string>;
  removeWorkDir(jobId: string): Promise<void>;
  /** Remove sobras no disco local mais antigas que `olderThanMs` (jobs órfãos). */
  sweepOrphans(olderThanMs: number, keep: (id: string) => boolean): Promise<number>;
}
