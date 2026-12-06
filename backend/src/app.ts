import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import type { Env } from './config/env';
import { HealthController } from './controllers/healthController';
import { MediaController } from './controllers/mediaController';
import { requireDeviceId } from './middlewares/deviceId';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler';
import { createLimiter } from './middlewares/rateLimit';
import { requestLogger } from './middlewares/requestLogger';
import type { AnalysisService } from './services/analysisService';
import type { JobService } from './services/jobService';
import type { Repository } from './services/repository';
import type { SystemMonitor } from './services/systemMonitor';
import type { StorageProvider } from './storage';

export interface AppDeps {
  env: Pick<
    Env,
    | 'TRUST_PROXY'
    | 'CORS_ORIGINS'
    | 'FILE_URL_SECRET'
    | 'METRICS_TOKEN'
    | 'RATE_LIMIT_WINDOW_SECONDS'
    | 'RATE_LIMIT_MAX'
    | 'RATE_LIMIT_ANALYZE_MAX'
    | 'RATE_LIMIT_DOWNLOAD_MAX'
  >;
  repo: Repository;
  storage: StorageProvider;
  analysis: AnalysisService;
  jobs: JobService;
  monitor: SystemMonitor;
}

export function createApp(deps: AppDeps): Express {
  const { env } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestLogger);
  app.use(helmet());
  const origins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  app.use(cors({ origin: origins.length ? origins : false }));
  app.use(express.json({ limit: '4kb' }));

  const health = new HealthController(deps.repo, deps.monitor, env.METRICS_TOKEN);
  app.get('/health', health.live);
  app.get('/health/ready', health.ready);
  app.get('/health/metrics', health.metrics);

  const media = new MediaController({
    analysis: deps.analysis,
    jobs: deps.jobs,
    repo: deps.repo,
    storage: deps.storage,
    secret: env.FILE_URL_SECRET,
  });
  const general = createLimiter(env.RATE_LIMIT_WINDOW_SECONDS, env.RATE_LIMIT_MAX);
  const analyzeLimit = createLimiter(env.RATE_LIMIT_WINDOW_SECONDS, env.RATE_LIMIT_ANALYZE_MAX);
  const downloadLimit = createLimiter(env.RATE_LIMIT_WINDOW_SECONDS, env.RATE_LIMIT_DOWNLOAD_MAX);

  const v1 = express.Router();
  v1.use(general);
  // Arquivos e miniaturas usam link temporário assinado (sem x-device-id).
  v1.get('/media/jobs/:id/file', media.file('file'));
  v1.get('/media/jobs/:id/thumbnail', media.file('thumb'));

  const authed = express.Router();
  authed.use(requireDeviceId as RequestHandler);
  authed.post('/analyze', analyzeLimit, media.analyze);
  authed.post('/download', downloadLimit, media.download);
  authed.get('/jobs', media.listJobs);
  authed.get('/jobs/:id', media.getJob);
  authed.delete('/jobs/:id', media.cancel);
  v1.use('/media', authed);

  app.use('/api/v1', v1);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
