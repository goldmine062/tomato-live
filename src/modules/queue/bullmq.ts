import { Queue } from 'bullmq';
import { createRedisClient } from '../../db/redis';
import { DispatchJobPayload } from '../dispatch/service';

export const DISPATCH_ORDER_QUEUE = 'dispatch-order';
export const OFFER_TIMEOUT_QUEUE = 'offer-timeout';

let dispatchQueue: Queue<DispatchJobPayload> | null = null;
let offerTimeoutQueue: Queue<{ offerId: string }> | null = null;

export function getDispatchQueue(): Queue<DispatchJobPayload> {
  if (!dispatchQueue) {
    dispatchQueue = new Queue<DispatchJobPayload>(DISPATCH_ORDER_QUEUE, {
      connection: createRedisClient({ maxRetriesPerRequest: null }),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 500 },
        removeOnComplete: 500,
        removeOnFail: 500
      }
    });
  }
  return dispatchQueue;
}

export function getOfferTimeoutQueue(): Queue<{ offerId: string }> {
  if (!offerTimeoutQueue) {
    offerTimeoutQueue = new Queue<{ offerId: string }>(OFFER_TIMEOUT_QUEUE, {
      connection: createRedisClient({ maxRetriesPerRequest: null }),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 500 },
        removeOnComplete: 500,
        removeOnFail: 500
      }
    });
  }
  return offerTimeoutQueue;
}

export async function enqueueDispatchJob(
  payload: DispatchJobPayload,
  delayMs = 0
): Promise<void> {
  const queue = getDispatchQueue();
  await queue.add('dispatch', payload, {
    delay: delayMs,
    jobId: `dispatch-${payload.order_id}-a${payload.attempt_no}`
  });
}

export async function enqueueOfferTimeoutJob(offerId: string, delayMs: number): Promise<void> {
  const queue = getOfferTimeoutQueue();
  await queue.add(
    'expire',
    { offerId },
    {
      delay: delayMs,
      jobId: `timeout-${offerId}`
    }
  );
}

export async function closeQueues(): Promise<void> {
  if (dispatchQueue) {
    await dispatchQueue.close();
    dispatchQueue = null;
  }
  if (offerTimeoutQueue) {
    await offerTimeoutQueue.close();
    offerTimeoutQueue = null;
  }
}
