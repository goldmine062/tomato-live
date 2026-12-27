import { FastifyInstance } from 'fastify';

export type Role = 'customer' | 'restaurant' | 'rider' | 'admin';

export interface AuthActor {
  sub: string;
  role: Role;
  actor_id: string;
}

export function signActorToken(fastify: FastifyInstance, payload: AuthActor): string {
  return fastify.jwt.sign(payload);
}
