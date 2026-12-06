import { z } from 'zod';

const int = (def: number, min = 0) => z.coerce.number().int().min(min).default(def);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(3000, 1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: int(0),
  CORS_ORIGINS: z.string().default(''),

  DATABASE_URL: z.string().default('postgres://videodl:videodl@localhost:5432/videodl'),
  FILE_URL_SECRET: z.string().min(32, 'FILE_URL_SECRET precisa ter ao menos 32 caracteres'),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:3000'),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./storage'),
  S3_BUCKET: z.string().default(''),
  S3_REGION: z.string().default(''),
  S3_PREFIX: z.string().default('videos/'),
  FILE_TTL_MINUTES: int(60, 1),
  ANALYSIS_TTL_MINUTES: int(30, 1),
  CLEANUP_INTERVAL_SECONDS: int(300, 5),

  MAX_FILE_SIZE_MB: int(200, 1),
  MAX_DURATION_SECONDS: int(1800, 1),
  MAX_CONCURRENT_JOBS: int(2, 1),
  MAX_QUEUED_JOBS_PER_DEVICE: int(3, 1),
  JOB_TIMEOUT_SECONDS: int(600, 10),
  ANALYZE_TIMEOUT_SECONDS: int(45, 5),
  RATE_LIMIT_WINDOW_SECONDS: int(60, 1),
  RATE_LIMIT_MAX: int(60, 1),
  RATE_LIMIT_ANALYZE_MAX: int(10, 1),
  RATE_LIMIT_DOWNLOAD_MAX: int(10, 1),

  YTDLP_PATH: z.string().default('yt-dlp'),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),

  MIN_FREE_DISK_MB: int(500),
  MAX_PARALLEL_ANALYSES: int(4, 1),
  /** Se definido, habilita GET /health/metrics (cabeçalho x-metrics-token). */
  METRICS_TOKEN: z.string().default(''),
});

export type Env = z.infer<typeof schema>;

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuração inválida: ${details}`);
  }
  const env = parsed.data;
  if (env.STORAGE_DRIVER === 's3' && (!env.S3_BUCKET || !env.S3_REGION)) {
    throw new Error('Configuração inválida: S3_BUCKET e S3_REGION são obrigatórios com STORAGE_DRIVER=s3');
  }
  return env;
}

let cached: Env | undefined;

/** Configuração carregada uma única vez do process.env. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

export function resetEnvCache(): void {
  cached = undefined;
}
