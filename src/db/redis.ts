import Redis from 'ioredis';
import { getConfig } from '../config/env';

let primaryRedis: Redis | null = null;
let subscriberRedis: Redis | null = null;

export function createRedisClient(overrides?: { maxRetriesPerRequest?: number | null }): Redis {
  const config = getConfig();
  const maxRetries =
    overrides && 'maxRetriesPerRequest' in overrides ? overrides.maxRetriesPerRequest : 3;
  return new Redis(config.REDIS_URL, {
    family: 0,
    maxRetriesPerRequest: maxRetries,
    enableReadyCheck: true,
    lazyConnect: false,
    retryStrategy: (times) => Math.min(times * 100, 2000)
  });
}

export function getRedis(): Redis {
  if (!primaryRedis) {
    primaryRedis = createRedisClient();
    primaryRedis.on('error', (err) => {
      console.error('[redis] error:', err.message);
    });
  }
  return primaryRedis;
}

export function getSubscriberRedis(): Redis {
  if (!subscriberRedis) {
    subscriberRedis = createRedisClient({ maxRetriesPerRequest: null });
    subscriberRedis.on('error', (err) => {
      console.error('[redis-sub] error:', err.message);
    });
  }
  return subscriberRedis;
}

export async function closeRedis(): Promise<void> {
  if (primaryRedis) {
    await primaryRedis.quit().catch(() => primaryRedis?.disconnect());
    primaryRedis = null;
  }
  if (subscriberRedis) {
    await subscriberRedis.quit().catch(() => subscriberRedis?.disconnect());
    subscriberRedis = null;
  }
}
