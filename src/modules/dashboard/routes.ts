import { FastifyInstance } from 'fastify';
import { getPool } from '../../db/pool';
import { renderDashboardHtml } from './page';

export function registerDashboardRoutes(fastify: FastifyInstance) {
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
