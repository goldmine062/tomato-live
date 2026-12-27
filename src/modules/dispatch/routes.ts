import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authenticate, requireRoles } from '../auth/guards';
import { acceptRiderOffer, getRiderPendingOffers } from './service';

const riderParamsSchema = z.object({
  id: z.string().uuid()
});

const offerAcceptParamsSchema = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid()
});

export function registerDispatchRoutes(
  fastify: FastifyInstance,
  options?: { onOutboxInserted?: () => void }
) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/riders/:id/offers',
    {
      preHandler: [authenticate, requireRoles('rider', 'admin')],
      schema: {
        tags: ['Dispatch'],
        summary: 'List active pending dispatch offers for a rider',
        security: [{ bearerAuth: [] }],
        params: riderParamsSchema
      }
    },
    async (request, reply) => {
      const result = await getRiderPendingOffers(request.actor!, request.params.id);
      return reply.status(200).send(result);
    }
  );

  app.post(
    '/api/riders/:id/offers/:offerId/accept',
    {
      preHandler: [authenticate, requireRoles('rider', 'admin')],
      schema: {
        tags: ['Dispatch'],
        summary: 'Atomically accept a pending dispatch offer',
        security: [{ bearerAuth: [] }],
        params: offerAcceptParamsSchema
      }
    },
    async (request, reply) => {
      const result = await acceptRiderOffer(
        request.actor!,
        request.params.id,
        request.params.offerId,
        options?.onOutboxInserted
      );
      return reply.status(200).send(result);
    }
  );
}
