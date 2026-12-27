import { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import { buildApp } from '../../src/app';
import { resetConfigCache } from '../../src/config/env';
import { runMigrations } from '../../src/db/migrate';
import { closePool, getPool } from '../../src/db/pool';
import { closeRedis, getRedis } from '../../src/db/redis';
import { computeWebhookSignature } from '../../src/modules/payments/signature';
import { closeQueues } from '../../src/modules/queue/bullmq';
import { startWorkers, WorkerRuntime } from '../../src/modules/queue/workers';

export interface TestHarness {
  app: FastifyInstance;
  workers: WorkerRuntime | null;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

async function ensureTestDatabaseExists(): Promise<void> {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) return;
  const parsed = new URL(dbUrl);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName || dbName === 'postgres') return;

  const adminUrl = new URL(dbUrl);
  adminUrl.pathname = '/postgres';
  const adminPool = new Pool({ connectionString: adminUrl.toString() });
  try {
    const existing = await adminPool.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (existing.rows.length === 0) {
      await adminPool.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`);
    }
  } finally {
    await adminPool.end();
  }
}

export async function createTestHarness(options?: {
  withWorkers?: boolean;
  envOverrides?: Record<string, string>;
}): Promise<TestHarness> {
  if (options?.envOverrides) {
    for (const [k, v] of Object.entries(options.envOverrides)) {
      process.env[k] = v;
    }
    resetConfigCache();
  }

  await ensureTestDatabaseExists();
  await runMigrations(getPool());
  const workers = options?.withWorkers ? startWorkers() : null;
  const app = await buildApp({
    logger: false,
    onOutboxInserted: workers ? () => workers.wakeOutbox() : undefined
  });
  await app.ready();

  const reset = async () => {
    const pool = getPool();
    await pool.query(`
      TRUNCATE TABLE
        delay_classifications,
        outbox_events,
        tracking_events,
        rider_assignments,
        rider_offers,
        dispatch_attempts,
        rider_locations,
        payment_webhook_events,
        payments,
        idempotency_keys,
        order_items,
        orders,
        riders,
        restaurants,
        customers,
        users
      RESTART IDENTITY CASCADE
    `);
    await getRedis().flushdb();
  };

  const close = async () => {
    if (workers) {
      await workers.stop();
    }
    await app.close();
    await closeQueues();
    await closeRedis();
    await closePool();
  };

  return { app, workers, reset, close };
}

export function buildSignedWebhook(
  body: Record<string, unknown>,
  secret = process.env.PAYMENT_WEBHOOK_SECRET || 'whsec_aiopen_r2_test',
  timestampUnix = Math.floor(Date.now() / 1000)
) {
  const rawBody = JSON.stringify(body);
  const sig = computeWebhookSignature(secret, timestampUnix, rawBody);
  return {
    rawBody,
    signatureHeader: `t=${timestampUnix},v1=${sig}`
  };
}
