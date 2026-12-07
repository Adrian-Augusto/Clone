import { createApp } from './app';
import { getEnv } from './config/env';
import { buildContainer } from './container';
import { logger } from './utils/logger';

async function main(): Promise<void> {
  const env = getEnv();
  const c = await buildContainer(env);
  const app = createApp({ env, repo: c.repo, storage: c.storage, analysis: c.analysis, jobs: c.jobs, monitor: c.monitor, auth: c.auth, billing: c.billing });
  const server = app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'API iniciada'));
  server.requestTimeout = 0; // downloads de arquivo podem demorar; o Nginx controla o limite
  server.headersTimeout = 20_000;

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'encerrando API');
    server.close(() => {
      void c.repo.close().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'falha ao iniciar a API');
  process.exit(1);
});
