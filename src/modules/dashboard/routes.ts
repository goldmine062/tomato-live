import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { getConfig } from '../../config/env';
import { getPool } from '../../db/pool';
import { authenticate, requireRoles } from '../auth/guards';
import { processPaymentWebhook } from '../payments/service';
import { computeWebhookSignature } from '../payments/signature';
import { renderDashboardHtml } from './page';

const orderIdParamsSchema = z.object({
  orderId: z.string().uuid()
});

export function registerDashboardRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  fastify.get(
    '/',
    {
      schema: {
        hide: true
      }
    },
    async (request, reply) => {
      const accept = String(request.headers.accept ?? '');
      if (accept.includes('text/html')) {
        return reply
          .status(200)
          .header('Content-Type', 'text/html; charset=utf-8')
          .send(renderDashboardHtml());
      }
      return reply.status(200).send({
        service: 'Tomato Live API',
        status: 'ok',
        docs: '/docs',
        openapi_json: '/docs/json',
        health: '/health',
        public_stats: '/api/public/stats'
      });
    }
  );

  app.get(
    '/api/customer/orders',
    {
      preHandler: [authenticate, requireRoles('customer', 'admin')],
      schema: {
        tags: ['Orders'],
        summary: 'List orders belonging to the authenticated customer',
        security: [{ bearerAuth: [] }]
      }
    },
    async (request, reply) => {
      const actor = request.actor!;
      const pool = getPool();
      const res = await pool.query<{
        id: string;
        status: string;
        payment_status: string;
        total: string;
        restaurant_id: string;
        rider_id: string | null;
        dropoff_lat: number;
        dropoff_lng: number;
        dropoff_address: string | null;
        current_eta_at: Date | null;
        created_at: Date;
        restaurant_name: string;
        rest_lat: number;
        rest_lng: number;
      }>(
        `SELECT o.id, o.status, o.payment_status, o.total, o.restaurant_id, o.rider_id,
                o.dropoff_lat, o.dropoff_lng, o.dropoff_address, o.current_eta_at, o.created_at,
                r.name AS restaurant_name, r.lat AS rest_lat, r.lng AS rest_lng
         FROM orders o
         JOIN restaurants r ON r.id = o.restaurant_id
         WHERE ($1 = 'admin' OR o.customer_id = $2)
         ORDER BY o.created_at DESC
         LIMIT 25`,
        [actor.role, actor.actor_id]
      );
      return reply.status(200).send({
        orders: res.rows.map((r) => ({
          id: r.id,
          status: r.status,
          payment_status: r.payment_status,
          total: Number(r.total),
          restaurant_id: r.restaurant_id,
          restaurant_name: r.restaurant_name,
          restaurant_coords: { lat: r.rest_lat, lng: r.rest_lng },
          rider_id: r.rider_id,
          dropoff: { lat: r.dropoff_lat, lng: r.dropoff_lng, address: r.dropoff_address },
          current_eta_at: r.current_eta_at ? r.current_eta_at.toISOString() : null,
          created_at: r.created_at.toISOString()
        }))
      });
    }
  );

  app.get(
    '/api/restaurant/orders',
    {
      preHandler: [authenticate, requireRoles('restaurant', 'admin')],
      schema: {
        tags: ['Orders'],
        summary: 'List orders belonging to the authenticated restaurant',
        security: [{ bearerAuth: [] }]
      }
    },
    async (request, reply) => {
      const actor = request.actor!;
      const pool = getPool();
      const res = await pool.query<{
        id: string;
        status: string;
        payment_status: string;
        total: string;
        rider_id: string | null;
        dropoff_lat: number;
        dropoff_lng: number;
        dropoff_address: string | null;
        created_at: Date;
      }>(
        `SELECT id, status, payment_status, total, rider_id,
                dropoff_lat, dropoff_lng, dropoff_address, created_at
         FROM orders
         WHERE ($1 = 'admin' OR restaurant_id = $2)
         ORDER BY created_at DESC
         LIMIT 25`,
        [actor.role, actor.actor_id]
      );
      const orderIds = res.rows.map((r) => r.id);
      const itemsByOrder = new Map<string, Array<{ name: string; quantity: number; unit_price: number }>>();
      if (orderIds.length > 0) {
        const itemsRes = await pool.query<{
          order_id: string;
          name: string;
          quantity: number;
          unit_price: string;
        }>(
          `SELECT order_id, name, quantity, unit_price
           FROM order_items
           WHERE order_id = ANY($1::uuid[])`,
          [orderIds]
        );
        for (const item of itemsRes.rows) {
          const list = itemsByOrder.get(item.order_id) ?? [];
          list.push({
            name: item.name,
            quantity: item.quantity,
            unit_price: Number(item.unit_price)
          });
          itemsByOrder.set(item.order_id, list);
        }
      }
      return reply.status(200).send({
        orders: res.rows.map((r) => ({
          id: r.id,
          status: r.status,
          payment_status: r.payment_status,
          total: Number(r.total),
          rider_id: r.rider_id,
          dropoff: { lat: r.dropoff_lat, lng: r.dropoff_lng, address: r.dropoff_address },
          items: itemsByOrder.get(r.id) ?? [],
          created_at: r.created_at.toISOString()
        }))
      });
    }
  );

  app.get(
    '/api/rider/orders',
    {
      preHandler: [authenticate, requireRoles('rider', 'admin')],
      schema: {
        tags: ['Dispatch'],
        summary: 'List orders assigned to the authenticated rider',
        security: [{ bearerAuth: [] }]
      }
    },
    async (request, reply) => {
      const actor = request.actor!;
      const pool = getPool();
      const [res, riderMeta] = await Promise.all([
        pool.query<{
          id: string;
          status: string;
          total: string;
          dropoff_lat: number;
          dropoff_lng: number;
          dropoff_address: string | null;
          restaurant_name: string;
          rest_lat: number;
          rest_lng: number;
          created_at: Date;
        }>(
          `SELECT o.id, o.status, o.total, o.dropoff_lat, o.dropoff_lng, o.dropoff_address,
                  r.name AS restaurant_name, r.lat AS rest_lat, r.lng AS rest_lng, o.created_at
           FROM orders o
           JOIN restaurants r ON r.id = o.restaurant_id
           WHERE ($1 = 'admin' OR o.rider_id = $2)
           ORDER BY o.updated_at DESC
           LIMIT 25`,
          [actor.role, actor.actor_id]
        ),
        actor.role === 'rider'
          ? pool.query<{
              is_online: boolean;
              active_deliveries: number;
              capacity: number;
            }>('SELECT is_online, active_deliveries, capacity FROM riders WHERE id = $1', [
              actor.actor_id
            ])
          : Promise.resolve({ rows: [] as Array<{ is_online: boolean; active_deliveries: number; capacity: number }> })
      ]);
      const rider = riderMeta.rows[0] ?? null;
      return reply.status(200).send({
        rider,
        orders: res.rows.map((r) => ({
          id: r.id,
          status: r.status,
          total: Number(r.total),
          restaurant_name: r.restaurant_name,
          restaurant_coords: { lat: r.rest_lat, lng: r.rest_lng },
          dropoff: { lat: r.dropoff_lat, lng: r.dropoff_lng, address: r.dropoff_address },
          created_at: r.created_at.toISOString()
        }))
      });
    }
  );

  app.post(
    '/api/demo/pay/:orderId',
    {
      preHandler: [authenticate, requireRoles('customer', 'admin')],
      schema: {
        tags: ['Payments'],
        summary: 'Simulate provider-signed payment checkout (env-flag gated)',
        security: [{ bearerAuth: [] }],
        params: orderIdParamsSchema
      }
    },
    async (request, reply) => {
      const config = getConfig();
      if (!config.ENABLE_EVAL_ENDPOINTS) {
        throw new AppError(404, 'ENDPOINT_DISABLED', 'Demo checkout endpoint is disabled');
      }

      const pool = getPool();
      const orderRes = await pool.query<{
        id: string;
        customer_id: string;
        total: string;
        currency: string;
      }>('SELECT id, customer_id, total, currency FROM orders WHERE id = $1', [
        request.params.orderId
      ]);
      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
      }
      if (request.actor!.role !== 'admin' && order.customer_id !== request.actor!.actor_id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only pay for your own orders');
      }

      const payload = {
        id: `evt_checkout_${order.id}`,
        type: 'payment.succeeded',
        data: {
          order_id: order.id,
          amount: Number(order.total),
          currency: order.currency
        }
      };
      const rawBody = JSON.stringify(payload);
      const ts = Math.floor(Date.now() / 1000);
      const sig = computeWebhookSignature(config.PAYMENT_WEBHOOK_SECRET, ts, rawBody);

      const result = await processPaymentWebhook({
        signatureHeader: `t=${ts},v1=${sig}`,
        rawBody,
        payload
      });

      return reply.status(200).send(result);
    }
  );

  fastify.get(
    '/api/public/stats',
    {
      schema: {
        tags: ['System'],
        summary: 'Aggregate non-sensitive operational metrics and DB invariant counts'
      }
    },
    async (_request, reply) => {
      const pool = getPool();
      const [ordersByStatusRes, ridersRes, dblAssignRes, capViolationRes, webhooksRes] =
        await Promise.all([
          pool.query<{ status: string; cnt: number }>(
            `SELECT status, COUNT(*)::int AS cnt FROM orders GROUP BY status`
          ),
          pool.query<{
            total: number;
            online: number;
            active_deliveries: number;
            total_capacity: number;
          }>(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE is_online = TRUE)::int AS online,
                    COALESCE(SUM(active_deliveries), 0)::int AS active_deliveries,
                    COALESCE(SUM(capacity), 0)::int AS total_capacity
             FROM riders`
          ),
          pool.query<{ cnt: number }>(
            `SELECT COUNT(*)::int AS cnt FROM (
               SELECT order_id FROM rider_assignments
               WHERE status IN ('ACTIVE', 'COMPLETED')
               GROUP BY order_id HAVING COUNT(*) > 1
             ) sub`
          ),
          pool.query<{ cnt: number }>(
            `SELECT COUNT(*)::int AS cnt FROM riders
             WHERE active_deliveries > capacity OR active_deliveries < 0`
          ),
          pool.query<{ cnt: number }>(
            `SELECT COUNT(*)::int AS cnt FROM payment_webhook_events`
          )
        ]);

      const byStatus: Record<string, number> = {
        PLACED: 0,
        ACCEPTED: 0,
        READY: 0,
        PICKED_UP: 0,
        DELIVERED: 0,
        CANCELLED: 0
      };
      let totalOrders = 0;
      for (const row of ordersByStatusRes.rows) {
        byStatus[row.status] = row.cnt;
        totalOrders += row.cnt;
      }
      const activeOrders =
        (byStatus.PLACED ?? 0) +
        (byStatus.ACCEPTED ?? 0) +
        (byStatus.READY ?? 0) +
        (byStatus.PICKED_UP ?? 0);

      const riderStats = ridersRes.rows[0] ?? {
        total: 0,
        online: 0,
        active_deliveries: 0,
        total_capacity: 0
      };

      return reply.status(200).send({
        orders: {
          total: totalOrders,
          active: activeOrders,
          by_status: byStatus
        },
        riders: riderStats,
        payments: {
          webhooks_processed: webhooksRes.rows[0]?.cnt ?? 0
        },
        invariants: {
          double_assignments: dblAssignRes.rows[0]?.cnt ?? 0,
          capacity_violations: capViolationRes.rows[0]?.cnt ?? 0
        }
      });
    }
  );
}
