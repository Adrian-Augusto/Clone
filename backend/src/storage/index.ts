import type { Env } from '../config/env';
import { LocalStorage } from './local';
import { S3Storage } from './s3';
import type { StorageProvider } from './types';

export * from './types';
export { LocalStorage } from './local';

export async function createStorage(env: Env): Promise<{ storage: StorageProvider; local: LocalStorage }> {
  const local = new LocalStorage(env.STORAGE_LOCAL_DIR);
  await local.init();
  if (env.STORAGE_DRIVER === 's3') {
    return { storage: new S3Storage(env.S3_BUCKET, env.S3_REGION, env.S3_PREFIX, local), local };
  }
  return { storage: local, local };
}
