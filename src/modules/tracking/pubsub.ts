import { getRedis } from '../../db/redis';

export interface TrackingEnvelope {
  version: '1.0';
  event_id: string;
  order_id: string;
  event_type: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export function trackingChannelForOrder(orderId: string): string {
  return `tracking:order:${orderId}`;
}

export async function publishTrackingEvent(
  orderId: string,
  eventType: string,
  payload: Record<string, unknown>,
  eventId?: string
): Promise<void> {
  const envelope: TrackingEnvelope = {
    version: '1.0',
    event_id: eventId ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    order_id: orderId,
    event_type: eventType,
    timestamp: new Date().toISOString(),
    payload
  };

  try {
    const redis = getRedis();
    await redis.publish(trackingChannelForOrder(orderId), JSON.stringify(envelope));
  } catch (err) {
    // Non-fatal: PostgreSQL tracking_events remains authoritative
    console.warn('[tracking-pubsub] publish failed:', (err as Error).message);
  }
}
