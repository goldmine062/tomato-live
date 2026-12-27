import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authenticate, requireRoles } from '../auth/guards';
import { ingestRiderLocation } from './service';

const riderIdParamsSchema = z.object({
  id: z.string().uuid()
});

const locationBodySchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    timestamp: z.union([z.string().min(1), z.number().positive()]).optional(),
    seq: z.number().int().nonnegative().optional()
  })
  .strict();

export function registerLocationRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/api/riders/:id/location',
    {
      preHandler: [authenticate, requireRoles('rider', 'admin')],
      schema: {
        tags: ['Locations'],
        summary: 'Ingest rider GPS ping (5s cadence)',
        security: [{ bearerAuth: [] }],
        params: riderIdParamsSchema,
        body: locationBodySchema
      }
    },
    async (request, reply) => {
      const result = await ingestRiderLocation(request.actor!, request.params.id, request.body);
      return reply.status(202).send(result);
    }
  );
}
