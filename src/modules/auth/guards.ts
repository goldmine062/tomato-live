import { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors';
import { AuthActor, Role } from './jwt';

declare module 'fastify' {
  interface FastifyRequest {
    actor?: AuthActor;
  }
}

export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  try {
    const decoded = await request.jwtVerify<AuthActor>();
    if (!decoded || !decoded.sub || !decoded.role || !decoded.actor_id) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid authentication token payload');
    }
    request.actor = decoded;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid authentication token');
  }
}

export function requireRoles(...allowedRoles: Role[]) {
  return async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (!request.actor) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (!allowedRoles.includes(request.actor.role)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `Role '${request.actor.role}' is not authorized to perform this action`
      );
    }
  };
}
