import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { processPaymentWebhook } from './service';

const webhookBodySchema = z.object({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(100),
  data: z.object({
    order_id: z.string().uuid(),
    amount: z.number().nonnegative(),
    currency: z.string().min(3).max(8).optional()
  })
});

export function registerPaymentRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/api/payments/webhook',
    {
      config: { rawBody: true },
      schema: {
        tags: ['Payments'],
        summary: 'Process signed payment provider webhook',
        headers: z.object({
          'x-signature': z.string().optional()
        }),
        body: webhookBodySchema
      }
    },
    async (request, reply) => {
      const rawBody = (request as { rawBody?: string | Buffer }).rawBody;
      if (rawBody === undefined) {
        throw new AppError(500, 'RAW_BODY_UNAVAILABLE', 'Raw request body not captured for HMAC check');
      }

      const signatureHeader =
        typeof request.headers['x-signature'] === 'string'
          ? request.headers['x-signature']
          : undefined;

      const result = await processPaymentWebhook({
        signatureHeader,
        rawBody,
        payload: request.body
      });

      return reply.status(200).send(result);
    }
  );
}
