import { getConfig } from './config/env';
import { runMigrations } from './db/migrate';
import { closePool, getPool } from './db/pool';
import { closeRedis } from './db/redis';
import { closeQueues } from './modules/queue/bullmq';
import { startWorkers } from './modules/queue/workers';

async function main() {
  getConfig();
  await runMigrations(getPool());

  const runtime = startWorkers();
  console.log('Tomato Live async workers started (dispatch, offer-timeout, outbox-relay, offline-reaper).');

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, stopping workers...`);
    await runtime.stop();
    await closeQueues();
    await closeRedis();
    await closePool();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Fatal worker startup error:', err);
  process.exit(1);
});
