import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authenticate, requireRoles } from '../auth/guards';
import { askOrderSupport } from './service';

const supportAskBodySchema = z
  .object({
    order_id: z.string().uuid(),
    question: z.string().min(2).max(1000)
  })
  .strict();

export function registerSupportRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/api/support/ask',
    {
      preHandler: [authenticate, requireRoles('customer', 'admin')],
      schema: {
        tags: ['AI Support'],
        summary: 'Ask order status or delay question grounded in live backend tools',
        security: [{ bearerAuth: [] }],
        body: supportAskBodySchema
      }
    },
    async (request, reply) => {
      const result = await askOrderSupport(
        request.actor!,
        request.body.order_id,
        request.body.question
      );
      return reply.status(200).send(result);
    }
  );
}
