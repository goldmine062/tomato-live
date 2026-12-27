import { buildApp } from './app';
import { getConfig } from './config/env';
import { runMigrations } from './db/migrate';
import { closePool, getPool } from './db/pool';
import { closeRedis } from './db/redis';
import { closeQueues } from './modules/queue/bullmq';
import { startWorkers, WorkerRuntime } from './modules/queue/workers';

async function main() {
  const config = getConfig();
  await runMigrations(getPool());

  let embeddedWorkers: WorkerRuntime | null = null;
  if (config.RUN_EMBEDDED_WORKER) {
    embeddedWorkers = startWorkers();
    console.log('Embedded async dispatch workers started inside server process.');
  }

  const app = await buildApp({
    onOutboxInserted: embeddedWorkers ? () => embeddedWorkers?.wakeOutbox() : undefined
  });
  await app.listen({ port: config.PORT, host: config.HOST });
  app.log.info(`Tomato Live API listening on http://${config.HOST}:${config.PORT} (docs at /docs)`);

  const shutdown = async (signal: string) => {
    app.log.info(`Received ${signal}, shutting down API...`);
    if (embeddedWorkers) {
      await embeddedWorkers.stop();
    }
    await app.close();
    await closeQueues();
    await closeRedis();
    await closePool();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
