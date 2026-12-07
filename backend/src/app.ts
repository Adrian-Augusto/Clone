import path from 'node:path';
import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import type { Env } from './config/env';
import { AuthController } from './controllers/authController';
import { BillingController } from './controllers/billingController';
import { HealthController } from './controllers/healthController';
import { MediaController } from './controllers/mediaController';
import { assertSameOrigin, identify, requireUser, sessionLoader, type SessionOptions } from './middlewares/session';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler';
import { createLimiter } from './middlewares/rateLimit';
import { requestLogger } from './middlewares/requestLogger';
import type { AnalysisService } from './services/analysisService';
import type { AuthService } from './services/authService';
import type { BillingService } from './services/billingService';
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
    | 'PUBLIC_BASE_URL'
    | 'SESSION_TTL_DAYS'
    | 'ALLOW_ANONYMOUS'
    | 'WEB_DIR'
  >;
  repo: Repository;
  storage: StorageProvider;
  analysis: AnalysisService;
  jobs: JobService;
  monitor: SystemMonitor;
  auth: AuthService;
  billing: BillingService;
}

export function createApp(deps: AppDeps): Express {
  const { env } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestLogger);
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'"],
          'img-src': ["'self'", 'data:', 'https:'],
          'connect-src': ["'self'"],
          'base-uri': ["'none'"],
          'form-action': ["'self'"],
          'frame-ancestors': ["'none'"],
          'object-src': ["'none'"],
        },
      },
      referrerPolicy: { policy: 'same-origin' },
    }),
  );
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

  const baseOrigin = new URL(env.PUBLIC_BASE_URL).origin;
  const sessionOpts: SessionOptions = {
    secureCookies: baseOrigin.startsWith('https:'),
    allowedOrigins: [baseOrigin, ...origins],
    allowAnonymous: env.ALLOW_ANONYMOUS,
    ttlMs: env.SESSION_TTL_DAYS * 24 * 3600_000,
  };
  const load = sessionLoader(deps.auth, sessionOpts);
  const authCtl = new AuthController(deps.auth, deps.jobs, sessionOpts);
  const billingCtl = new BillingController(deps.billing);
  const loginLimit = createLimiter(15 * 60, 30);
  const registerLimit = createLimiter(60 * 60, 10);
  const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };

  const v1 = express.Router();
  v1.use(general);

  const originGuard: RequestHandler = (req, _res, next) => {
    try {
      assertSameOrigin(req, sessionOpts.allowedOrigins);
      next();
    } catch (err) {
      next(err);
    }
  };
  const account = express.Router();
  account.use(noStore, originGuard);
  account.post('/register', registerLimit, load, authCtl.register);
  account.post('/login', loginLimit, load, authCtl.login);
  account.post('/logout', load, authCtl.logout);
  account.post('/logout-all', load, requireUser as RequestHandler, authCtl.logoutEverywhere);
  account.post('/password', load, requireUser as RequestHandler, authCtl.changePassword);
  account.get('/me', load, requireUser as RequestHandler, identify(sessionOpts), authCtl.me);
  v1.use('/auth', account);

  const billing = express.Router();
  billing.use(noStore);
  billing.post('/webhook', billingCtl.webhook);
  billing.get('/status', billingCtl.status);
  billing.post('/subscribe', load, requireUser as RequestHandler, billingCtl.subscribe);
  billing.post('/refresh', load, requireUser as RequestHandler, billingCtl.refresh);
  billing.post('/cancel', load, requireUser as RequestHandler, billingCtl.cancel);
  v1.use('/billing', billing);

  // Arquivos e miniaturas usam link temporário assinado (sem x-device-id).
  v1.get('/media/jobs/:id/file', media.file('file'));
  v1.get('/media/jobs/:id/thumbnail', media.file('thumb'));

  const authed = express.Router();
  authed.use(load, identify(sessionOpts));
  authed.get('/quota', media.quota);
  authed.post('/analyze', analyzeLimit, media.analyze);
  authed.post('/download', downloadLimit, media.download);
  authed.get('/jobs', media.listJobs);
  authed.get('/jobs/:id', media.getJob);
  authed.delete('/jobs/:id', media.cancel);
  v1.use('/media', authed);

  app.use('/api/v1', v1);

  // Página web (arquivos estáticos). Fica depois da API; o que não existir cai no 404 em JSON.
  const webDir = env.WEB_DIR ? path.resolve(env.WEB_DIR) : path.resolve(process.cwd(), '..', 'web');
  app.use(
    express.static(webDir, {
      index: 'index.html',
      dotfiles: 'ignore',
      setHeaders: (res, file) => {
        res.setHeader('Cache-Control', file.endsWith('.html') ? 'no-cache' : 'public, max-age=3600');
      },
    }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
