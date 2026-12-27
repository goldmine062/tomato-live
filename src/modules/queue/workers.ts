import { Worker } from 'bullmq';
import { getConfig } from '../../config/env';
import { createRedisClient } from '../../db/redis';
import {
  dispatchOrderAttempt,
  DispatchJobPayload,
  expirePendingOffer,
  sweepExpiredOffers
} from '../dispatch/service';
import { reapOfflineRiders } from '../locations/service';
import {
  DISPATCH_ORDER_QUEUE,
  enqueueDispatchJob,
  enqueueOfferTimeoutJob,
  OFFER_TIMEOUT_QUEUE
} from './bullmq';
import { relayPendingOutboxEvents } from './outbox-relay';

export interface WorkerRuntime {
  stop: () => Promise<void>;
  wakeOutbox: () => void;
}

export function startWorkers(): WorkerRuntime {
  const config = getConfig();

  const dispatchWorker = new Worker<DispatchJobPayload>(
    DISPATCH_ORDER_QUEUE,
    async (job) => {
      const outcome = await dispatchOrderAttempt(job.data);
      if (outcome.action === 'OFFER_CREATED' && outcome.offerId) {
        await enqueueOfferTimeoutJob(outcome.offerId, config.DISPATCH_OFFER_TTL_SECONDS * 1000);
      } else if (outcome.action === 'RETRY_LATER' && outcome.nextAttemptNo) {
        await enqueueDispatchJob(
          {
            order_id: job.data.order_id,
            attempt_no: outcome.nextAttemptNo,
            excluded_rider_ids: outcome.excludedRiderIds ?? job.data.excluded_rider_ids
          },
          outcome.retryDelayMs ?? 1500
        );
      }
    },
    {
      connection: createRedisClient({ maxRetriesPerRequest: null }),
      concurrency: 20
    }
  );

  const timeoutWorker = new Worker<{ offerId: string }>(
    OFFER_TIMEOUT_QUEUE,
    async (job) => {
      const res = await expirePendingOffer(job.data.offerId);
      if (res.expired && res.requeue) {
        await enqueueDispatchJob(res.requeue);
      }
    },
    {
      connection: createRedisClient({ maxRetriesPerRequest: null }),
      concurrency: 20
    }
  );

  dispatchWorker.on('failed', (job, err) => {
    console.error(`[dispatch-worker] job ${job?.id} failed:`, err.message);
  });
  timeoutWorker.on('failed', (job, err) => {
    console.error(`[timeout-worker] job ${job?.id} failed:`, err.message);
  });

  let relaying = false;
  const runRelay = async () => {
    if (relaying) return;
    relaying = true;
    try {
      await relayPendingOutboxEvents();
    } catch (err) {
      console.error('[outbox-relay] error:', (err as Error).message);
    } finally {
      relaying = false;
    }
  };

  const outboxTimer = setInterval(() => {
    void runRelay();
  }, 500);

  const expirySweepTimer = setInterval(async () => {
    try {
      const requeues = await sweepExpiredOffers();
      for (const req of requeues) {
        await enqueueDispatchJob(req);
      }
    } catch (err) {
      console.error('[expiry-sweeper] error:', (err as Error).message);
    }
  }, 5000);

  const offlineReaperTimer = setInterval(async () => {
    try {
      await reapOfflineRiders();
    } catch (err) {
      console.error('[offline-reaper] error:', (err as Error).message);
    }
  }, 10000);

  return {
    wakeOutbox: () => {
      setImmediate(() => {
        void runRelay();
      });
    },
    stop: async () => {
      clearInterval(outboxTimer);
      clearInterval(expirySweepTimer);
      clearInterval(offlineReaperTimer);
      await dispatchWorker.close();
      await timeoutWorker.close();
    }
  };
}
