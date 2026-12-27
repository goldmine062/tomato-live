import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { getConfig } from '../../config/env';
import { withTransaction } from '../../db/pool';
import { getRedis } from '../../db/redis';
import { signActorToken } from '../auth/jwt';
import { REDIS_RIDERS_GEO_KEY, REDIS_RIDERS_LAST_SEEN_KEY, redisRiderLocKey } from '../locations/service';

const evalActorsBodySchema = z
  .object({
    riders: z.number().int().min(0).max(500),
    restaurants: z.number().int().min(0).max(200),
    customers: z.number().int().min(0).max(500),
    near: z.object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180)
    }),
    rider_capacity: z.number().int().min(1).max(10).optional()
  })
  .strict();

function jitterCoord(base: number, index: number, spreadDeg = 0.004): number {
  const offset = (((index * 37) % 100) / 100 - 0.5) * 2 * spreadDeg;
  return Number((base + offset).toFixed(6));
}

export function registerEvalRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/api/eval/actors',
    {
      schema: {
        tags: ['Evaluation'],
        summary: 'Seed riders, restaurants, and customers near coordinates (env-flag gated)',
        body: evalActorsBodySchema
      }
    },
    async (request, reply) => {
      const config = getConfig();
      if (!config.ENABLE_EVAL_ENDPOINTS) {
        throw new AppError(404, 'ENDPOINT_DISABLED', 'Evaluation endpoint is disabled');
      }

      const {
        riders: riderCount,
        restaurants: restaurantCount,
        customers: customerCount,
        near,
        rider_capacity
      } = request.body;
      const capacity = rider_capacity ?? config.DEFAULT_RIDER_CAPACITY;

      const created = await withTransaction(async (client: PoolClient) => {
        const ridersOut: Array<{ id: string; token: string; capacity: number; lat: number; lng: number }> = [];
        const restaurantsOut: Array<{ id: string; token: string }> = [];
        const customersOut: Array<{ id: string; token: string }> = [];

        for (let i = 0; i < riderCount; i++) {
          const lat = jitterCoord(near.lat, i + 1);
          const lng = jitterCoord(near.lng, i + 17);
          const userRes = await client.query<{ id: string }>(
            `INSERT INTO users (role) VALUES ('rider') RETURNING id`
          );
          const userId = userRes.rows[0]!.id;
          const riderRes = await client.query<{ id: string }>(
            `INSERT INTO riders (user_id, name, capacity, is_online, last_seen_at, current_lat, current_lng)
             VALUES ($1, $2, $3, TRUE, NOW(), $4, $5)
             RETURNING id`,
            [userId, `Eval Rider ${i + 1}`, capacity, lat, lng]
          );
          const riderId = riderRes.rows[0]!.id;
          const token = signActorToken(fastify, { sub: userId, role: 'rider', actor_id: riderId });
          ridersOut.push({ id: riderId, token, capacity, lat, lng });
        }

        for (let i = 0; i < restaurantCount; i++) {
          const lat = jitterCoord(near.lat, i + 31);
          const lng = jitterCoord(near.lng, i + 53);
          const userRes = await client.query<{ id: string }>(
            `INSERT INTO users (role) VALUES ('restaurant') RETURNING id`
          );
          const userId = userRes.rows[0]!.id;
          const restRes = await client.query<{ id: string }>(
            `INSERT INTO restaurants (user_id, name, lat, lng)
             VALUES ($1, $2, $3, $4)
             RETURNING id`,
            [userId, `Eval Restaurant ${i + 1}`, lat, lng]
          );
          const restaurantId = restRes.rows[0]!.id;
          const token = signActorToken(fastify, {
            sub: userId,
            role: 'restaurant',
            actor_id: restaurantId
          });
          restaurantsOut.push({ id: restaurantId, token });
        }

        for (let i = 0; i < customerCount; i++) {
          const userRes = await client.query<{ id: string }>(
            `INSERT INTO users (role) VALUES ('customer') RETURNING id`
          );
          const userId = userRes.rows[0]!.id;
          const custRes = await client.query<{ id: string }>(
            `INSERT INTO customers (user_id, name) VALUES ($1, $2) RETURNING id`,
            [userId, `Eval Customer ${i + 1}`]
          );
          const customerId = custRes.rows[0]!.id;
          const token = signActorToken(fastify, {
            sub: userId,
            role: 'customer',
            actor_id: customerId
          });
          customersOut.push({ id: customerId, token });
        }

        return { ridersOut, restaurantsOut, customersOut };
      });

      // Seed Redis GEO & ZSET for seeded riders
      if (created.ridersOut.length > 0) {
        try {
          const redis = getRedis();
          const nowMs = Date.now();
          const pipeline = redis.pipeline();
          for (const r of created.ridersOut) {
            pipeline.geoadd(REDIS_RIDERS_GEO_KEY, r.lng, r.lat, r.id);
            pipeline.hset(redisRiderLocKey(r.id), {
              lat: String(r.lat),
              lng: String(r.lng),
              ts: String(nowMs)
            });
            pipeline.zadd(REDIS_RIDERS_LAST_SEEN_KEY, nowMs, r.id);
          }
          await pipeline.exec();
        } catch (err) {
          console.warn('[eval] Redis seed failed, PostgreSQL fallback active:', (err as Error).message);
        }
      }

      return reply.status(201).send({
        riders: created.ridersOut.map(({ id, token, capacity: cap }) => ({
          id,
          token,
          capacity: cap
        })),
        restaurants: created.restaurantsOut,
        customers: created.customersOut
      });
    }
  );
}
