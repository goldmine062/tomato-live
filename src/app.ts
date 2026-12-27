import crypto from 'crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { FastifyInstance } from 'fastify';
import rawBody from 'fastify-raw-body';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler
} from 'fastify-type-provider-zod';
import { ZodError } from 'zod';
import { AppError, formatErrorResponse } from './common/errors';
import { getConfig } from './config/env';
import { getPool } from './db/pool';
import { getRedis } from './db/redis';
import { registerDispatchRoutes } from './modules/dispatch/routes';
import { registerEvalRoutes } from './modules/eval/routes';
import { registerLocationRoutes } from './modules/locations/routes';
import { registerOrderRoutes } from './modules/orders/routes';
import { registerPaymentRoutes } from './modules/payments/routes';
import { relayPendingOutboxEvents } from './modules/queue/outbox-relay';
import { registerSupportRoutes } from './modules/support/routes';
import { registerTrackingRoutes } from './modules/tracking/routes';

export interface BuildAppOptions {
  logger?: boolean;
  onOutboxInserted?: () => void;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = getConfig();

  const fastify = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: config.LOG_LEVEL,
            redact: ['req.headers.authorization', 'req.headers["x-signature"]']
          },
    bodyLimit: 1048576, // 1 MB
    genReqId: () => `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
  });

  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);

  await fastify.register(helmet, {
    contentSecurityPolicy: false // Allow Swagger UI assets at /docs
  });

  await fastify.register(cors, {
    origin: config.CORS_ORIGIN === '*' ? true : config.CORS_ORIGIN.split(',').map((s) => s.trim())
  });

  await fastify.register(rawBody, {
    field: 'rawBody',
    global: false,
    encoding: 'utf8',
    runFirst: true
  });

  await fastify.register(jwt, {
    secret: config.JWT_SECRET,
    sign: {
      expiresIn: config.JWT_EXPIRES_IN
    }
  });

  await fastify.register(rateLimit, {
    max: config.RATE_LIMIT_MAX_RPM,
    timeWindow: '1 minute',
    redis: getRedis(),
    skipOnError: true,
    keyGenerator: (request) => {
      const auth = request.headers.authorization;
      if (auth && auth.startsWith('Bearer ')) {
        return crypto.createHash('sha256').update(auth).digest('hex').slice(0, 24);
      }
      return request.ip;
    },
    errorResponseBuilder: (_request, context) =>
      new AppError(
        429,
        'RATE_LIMIT_EXCEEDED',
        `Rate limit exceeded. Try again in ${Math.ceil(context.ttl / 1000)}s.`
      )
  });

  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'Tomato Live API',
        description:
          'Real-time order dispatch, concurrency-safe rider assignment, payment webhooks, SSE tracking, and grounded AI support.',
        version: '1.0.0'
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT'
          }
        }
      }
    },
    transform: jsonSchemaTransform
  });

  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true
    }
  });

  fastify.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .status(error.statusCode)
        .send(formatErrorResponse(error.code, error.message, request.id));
    }

    if (error instanceof ZodError || (error as { validation?: unknown }).validation) {
      const message =
        error instanceof ZodError
          ? error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')
          : error.message;
      return reply.status(400).send(formatErrorResponse('VALIDATION_ERROR', message, request.id));
    }

    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    if (statusCode === 429) {
      return reply
        .status(429)
        .send(formatErrorResponse('RATE_LIMIT_EXCEEDED', error.message, request.id));
    }

    if (statusCode >= 400 && statusCode < 500) {
      return reply
        .status(statusCode)
        .send(formatErrorResponse('REQUEST_ERROR', error.message, request.id));
    }

    request.log.error({ err: error }, 'Unhandled server error');
    return reply
      .status(500)
      .send(formatErrorResponse('INTERNAL_SERVER_ERROR', 'An unexpected error occurred', request.id));
  });

  fastify.setNotFoundHandler((request, reply) => {
    return reply
      .status(404)
      .send(formatErrorResponse('NOT_FOUND', `Route ${request.method} ${request.url} not found`, request.id));
  });

  fastify.get(
    '/',
    {
      schema: {
        tags: ['System'],
        summary: 'API root index'
      }
    },
    async (_request, reply) => {
      return reply.status(200).send({
        service: 'Tomato Live API',
        status: 'ok',
        docs: '/docs',
        openapi_json: '/docs/json',
        health: '/health'
      });
    }
  );

  fastify.get(
    '/health',
    {
      schema: {
        tags: ['System'],
        summary: 'Health check for API, PostgreSQL, and Redis'
      }
    },
    async (_request, reply) => {
      let dbOk = false;
      let redisOk = false;
      try {
        await getPool().query('SELECT 1');
        dbOk = true;
      } catch {
        dbOk = false;
      }
      try {
        const pong = await getRedis().ping();
        redisOk = pong === 'PONG';
      } catch {
        redisOk = false;
      }

      const healthy = dbOk && redisOk;
      return reply.status(healthy ? 200 : 503).send({
        status: healthy ? 'ok' : 'degraded',
        db: dbOk ? 'up' : 'down',
        redis: redisOk ? 'up' : 'down'
      });
    }
  );

  const wakeOutbox =
    options.onOutboxInserted ??
    (() => {
      setImmediate(() => {
        void relayPendingOutboxEvents().catch(() => {});
      });
    });

  registerOrderRoutes(fastify, { onOutboxInserted: wakeOutbox });
  registerPaymentRoutes(fastify);
  registerLocationRoutes(fastify);
  registerDispatchRoutes(fastify, { onOutboxInserted: wakeOutbox });
  registerTrackingRoutes(fastify);
  registerSupportRoutes(fastify);
  registerEvalRoutes(fastify);

  return fastify;
}
