import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { getPool } from '../../db/pool';
import { getSubscriberRedis } from '../../db/redis';
import { authenticate, requireRoles } from '../auth/guards';
import { calculateOrderEta } from './eta';
import { trackingChannelForOrder } from './pubsub';

type Listener = (message: string) => void;

class TrackingSubscriptionHub {
  private listeners = new Map<string, Set<Listener>>();
  private initialized = false;

  private ensureInit() {
    if (this.initialized) return;
    this.initialized = true;
    const sub = getSubscriberRedis();
    sub.on('message', (channel: string, message: string) => {
      const set = this.listeners.get(channel);
      if (!set) return;
      for (const fn of set) {
        fn(message);
      }
    });
  }

  async subscribe(orderId: string, listener: Listener): Promise<() => Promise<void>> {
    this.ensureInit();
    const channel = trackingChannelForOrder(orderId);
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
      await getSubscriberRedis().subscribe(channel);
    }
    set.add(listener);

    return async () => {
      const current = this.listeners.get(channel);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(channel);
        await getSubscriberRedis().unsubscribe(channel).catch(() => {});
      }
    };
  }
}

const hub = new TrackingSubscriptionHub();

const trackParamsSchema = z.object({
  id: z.string().uuid()
});

export function registerTrackingRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/orders/:id/track',
    {
      preHandler: [authenticate, requireRoles('customer', 'admin')],
      schema: {
        tags: ['Tracking'],
        summary: 'Subscribe to live order status, rider GPS, and ETA via SSE',
        security: [{ bearerAuth: [] }],
        params: trackParamsSchema
      }
    },
    async (request, reply) => {
      const orderId = request.params.id;
      const actor = request.actor!;
      const pool = getPool();

      const orderRes = await pool.query<{
        id: string;
        customer_id: string;
        restaurant_id: string;
        rider_id: string | null;
        status: string;
        payment_status: string;
        accepted_at: Date | null;
        ready_at: Date | null;
        dropoff_lat: number;
        dropoff_lng: number;
        rest_lat: number;
        rest_lng: number;
        avg_prep_seconds: number;
      }>(
        `SELECT o.id, o.customer_id, o.restaurant_id, o.rider_id, o.status, o.payment_status,
                o.accepted_at, o.ready_at, o.dropoff_lat, o.dropoff_lng,
                r.lat AS rest_lat, r.lng AS rest_lng, r.avg_prep_seconds
         FROM orders o
         JOIN restaurants r ON r.id = o.restaurant_id
         WHERE o.id = $1`,
        [orderId]
      );

      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
      }

      if (actor.role !== 'admin' && order.customer_id !== actor.actor_id) {
        throw new AppError(403, 'FORBIDDEN', 'Customers can only track their own orders');
      }

      let riderCoords: { lat: number; lng: number } | null = null;
      let riderLastSeenAt: Date | null = null;
      let riderOnline = false;
      if (order.rider_id) {
        const riderRes = await pool.query<{
          current_lat: number | null;
          current_lng: number | null;
          last_seen_at: Date | null;
          is_online: boolean;
        }>('SELECT current_lat, current_lng, last_seen_at, is_online FROM riders WHERE id = $1', [
          order.rider_id
        ]);
        const r = riderRes.rows[0];
        if (r) {
          riderOnline = r.is_online;
          if (r.current_lat !== null && r.current_lng !== null) {
            riderCoords = { lat: r.current_lat, lng: r.current_lng };
            riderLastSeenAt = r.last_seen_at;
          }
        }
      }

      const eta = calculateOrderEta({
        orderStatus: order.status,
        acceptedAt: order.accepted_at,
        readyAt: order.ready_at,
        restaurantCoords: { lat: order.rest_lat, lng: order.rest_lng },
        dropoffCoords: { lat: order.dropoff_lat, lng: order.dropoff_lng },
        avgPrepSeconds: order.avg_prep_seconds,
        riderCoords,
        riderLastSeenAt
      });

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });

      const writeSse = (event: string, id: string, data: unknown) => {
        if (reply.raw.writableEnded) return;
        reply.raw.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      // 1. Initial snapshot
      writeSse('order.snapshot', '0', {
        version: '1.0',
        event_id: '0',
        order_id: order.id,
        event_type: 'order.snapshot',
        timestamp: new Date().toISOString(),
        payload: {
          status: order.status,
          payment_status: order.payment_status,
          rider_id: order.rider_id,
          rider_online: riderOnline,
          rider_location: riderCoords,
          eta_status: eta.eta_status,
          eta_seconds: eta.eta_seconds,
          eta_at: eta.eta_at
        }
      });

      // 2. Replay missed events if Last-Event-ID header present
      const lastEventIdHeader = request.headers['last-event-id'];
      const lastEventId =
        typeof lastEventIdHeader === 'string' && /^\d+$/.test(lastEventIdHeader)
          ? lastEventIdHeader
          : null;

      if (lastEventId !== null) {
        const missed = await pool.query<{
          id: string;
          event_type: string;
          payload: Record<string, unknown>;
          created_at: Date;
        }>(
          `SELECT id::text, event_type, payload, created_at
           FROM tracking_events
           WHERE order_id = $1 AND id > $2
           ORDER BY id ASC
           LIMIT 100`,
          [orderId, lastEventId]
        );
        for (const evt of missed.rows) {
          writeSse(evt.event_type, evt.id, {
            version: '1.0',
            event_id: evt.id,
            order_id: orderId,
            event_type: evt.event_type,
            timestamp: evt.created_at.toISOString(),
            payload: evt.payload
          });
        }
      }

      // 3. Subscribe to live Redis Pub/Sub events
      const unsubscribe = await hub.subscribe(orderId, (rawMessage) => {
        try {
          const parsed = JSON.parse(rawMessage) as {
            event_type?: string;
            event_id?: string;
          };
          writeSse(parsed.event_type ?? 'message', parsed.event_id ?? String(Date.now()), parsed);
        } catch {
          // Ignore malformed pubsub payload
        }
      });

      const heartbeat = setInterval(() => {
        if (!reply.raw.writableEnded) {
          reply.raw.write(': heartbeat\n\n');
        }
      }, 15000);

      let cleaned = false;
      const cleanup = async () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(heartbeat);
        await unsubscribe();
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      };

      request.raw.on('close', () => {
        void cleanup();
      });
      request.raw.on('error', () => {
        void cleanup();
      });

      return reply.hijack();
    }
  );
}
