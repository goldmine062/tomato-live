import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { authenticate, requireRoles } from '../auth/guards';
import { createOrder, getOrderById, transitionOrderStatus } from './service';

const orderItemSchema = z.object({
  name: z.string().min(1).max(200),
  quantity: z.number().int().positive().max(100),
  unit_price: z.number().nonnegative().max(100000)
});

const rawCreateOrderBodySchema = z
  .object({
    restaurant_id: z.string().uuid(),
    items: z.array(orderItemSchema).min(1).optional(),
    total: z.number().nonnegative().max(1000000).optional(),
    currency: z.string().min(3).max(8).optional().default('INR'),
    dropoff: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        address: z.string().max(500).optional()
      })
      .optional(),
    delivery_location: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        address: z.string().max(500).optional()
      })
      .optional(),
    dropoff_lat: z.number().min(-90).max(90).optional(),
    dropoff_lng: z.number().min(-180).max(180).optional(),
    dropoff_address: z.string().max(500).optional()
  })
  .strict();

const statusBodySchema = z
  .object({
    status: z.enum(['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']),
    reason: z.string().max(500).optional()
  })
  .strict();

const orderIdParamsSchema = z.object({
  id: z.string().uuid()
});

export function registerOrderRoutes(
  fastify: FastifyInstance,
  options?: { onOutboxInserted?: () => void }
) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/api/orders',
    {
      preHandler: [authenticate, requireRoles('customer')],
      schema: {
        tags: ['Orders'],
        summary: 'Create a new order (idempotent via Idempotency-Key)',
        security: [{ bearerAuth: [] }],
        headers: z.object({
          'idempotency-key': z.string().min(1).max(255).optional()
        }),
        body: rawCreateOrderBodySchema
      }
    },
    async (request, reply) => {
      const idempotencyKeyHeader = request.headers['idempotency-key'];
      const idempotencyKey =
        typeof idempotencyKeyHeader === 'string' ? idempotencyKeyHeader.trim() : '';

      if (!idempotencyKey) {
        throw new AppError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header is required');
      }

      const body = request.body;
      const dropoff =
        body.dropoff ??
        body.delivery_location ??
        (body.dropoff_lat !== undefined && body.dropoff_lng !== undefined
          ? {
              lat: body.dropoff_lat,
              lng: body.dropoff_lng,
              address: body.dropoff_address
            }
          : undefined);

      if (!dropoff) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Dropoff coordinates (dropoff: {lat, lng} or dropoff_lat/dropoff_lng) are required'
        );
      }

      if ((!body.items || body.items.length === 0) && body.total === undefined) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Either items or total must be provided');
      }

      const result = await createOrder(request.actor!, idempotencyKey, {
        restaurant_id: body.restaurant_id,
        items: body.items,
        total: body.total,
        currency: body.currency,
        dropoff
      });

      return reply.status(result.statusCode).send(result.body);
    }
  );

  app.get(
    '/api/orders/:id',
    {
      preHandler: [authenticate, requireRoles('customer', 'restaurant', 'rider', 'admin')],
      schema: {
        tags: ['Orders'],
        summary: 'Get order details',
        security: [{ bearerAuth: [] }],
        params: orderIdParamsSchema
      }
    },
    async (request, reply) => {
      const order = await getOrderById(request.actor!, request.params.id);
      return reply.status(200).send(order);
    }
  );

  app.post(
    '/api/orders/:id/status',
    {
      preHandler: [authenticate, requireRoles('customer', 'restaurant', 'rider', 'admin')],
      schema: {
        tags: ['Orders'],
        summary: 'Transition order status via state machine',
        security: [{ bearerAuth: [] }],
        params: orderIdParamsSchema,
        body: statusBodySchema
      }
    },
    async (request, reply) => {
      const updated = await transitionOrderStatus(
        request.actor!,
        request.params.id,
        request.body.status,
        request.body.reason,
        options?.onOutboxInserted
      );
      return reply.status(200).send(updated);
    }
  );
}
