import { PoolClient } from 'pg';
import { withTransaction } from '../../db/pool';
import { enqueueDispatchJob } from './bullmq';

export async function relayPendingOutboxEvents(): Promise<number> {
  const claimed = await withTransaction(async (client: PoolClient) => {
    const res = await client.query<{
      id: string;
      event_type: string;
      payload: {
        order_id: string;
        attempt_no: number;
        excluded_rider_ids: string[];
      };
      attempts: number;
    }>(
      `SELECT id, event_type, payload, attempts
       FROM outbox_events
       WHERE status = 'PENDING' AND next_attempt_at <= NOW()
       ORDER BY created_at ASC
       LIMIT 50
       FOR UPDATE SKIP LOCKED`
    );

    if (res.rows.length === 0) return [];

    for (const row of res.rows) {
      try {
        if (row.event_type === 'ORDER_READY') {
          await enqueueDispatchJob({
            order_id: row.payload.order_id,
            attempt_no: row.payload.attempt_no ?? 1,
            excluded_rider_ids: row.payload.excluded_rider_ids ?? []
          });
        }
        await client.query(
          `UPDATE outbox_events
           SET status = 'PUBLISHED', published_at = NOW()
           WHERE id = $1`,
          [row.id]
        );
      } catch (err) {
        const nextAttempts = row.attempts + 1;
        const status = nextAttempts >= 20 ? 'FAILED' : 'PENDING';
        await client.query(
          `UPDATE outbox_events
           SET attempts = $1,
               status = $2,
               next_attempt_at = NOW() + make_interval(secs => LEAST(30, $1 * 2))
           WHERE id = $3`,
          [nextAttempts, status, row.id]
        );
        console.warn('[outbox-relay] Failed to publish outbox event:', (err as Error).message);
      }
    }

    return res.rows;
  });

  return claimed.length;
}
