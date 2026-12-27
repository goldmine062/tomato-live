import { Role } from '../auth/jwt';

export type OrderStatus = 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';
export type PaymentStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';

export const LEGAL_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: []
};

export interface TransitionEvaluationInput {
  currentStatus: OrderStatus;
  targetStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  actorRole: Role;
  isOwningCustomer: boolean;
  isOwningRestaurant: boolean;
  isAssignedRider: boolean;
  hasAssignedRider: boolean;
}

export type TransitionEvaluationResult =
  | { allowed: true; idempotentNoOp: boolean }
  | { allowed: false; statusCode: number; code: string; message: string };

export function evaluateOrderTransition(
  input: TransitionEvaluationInput
): TransitionEvaluationResult {
  const {
    currentStatus,
    targetStatus,
    paymentStatus,
    actorRole,
    isOwningCustomer,
    isOwningRestaurant,
    isAssignedRider,
    hasAssignedRider
  } = input;

  const isAdmin = actorRole === 'admin';

  // Option A: Repeated acceptance by owning restaurant/admin is idempotent when already ACCEPTED
  if (currentStatus === 'ACCEPTED' && targetStatus === 'ACCEPTED') {
    if (!isAdmin && !(actorRole === 'restaurant' && isOwningRestaurant)) {
      return {
        allowed: false,
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Only the owning restaurant or admin can accept this order'
      };
    }
    if (paymentStatus !== 'SUCCEEDED') {
      return {
        allowed: false,
        statusCode: 409,
        code: 'PAYMENT_REQUIRED',
        message: 'Order cannot be accepted before payment succeeds'
      };
    }
    return { allowed: true, idempotentNoOp: true };
  }

  const allowedTargets = LEGAL_TRANSITIONS[currentStatus];
  if (!allowedTargets.includes(targetStatus)) {
    return {
      allowed: false,
      statusCode: 409,
      code: 'INVALID_STATE_TRANSITION',
      message: `Cannot transition order from ${currentStatus} to ${targetStatus}`
    };
  }

  if (targetStatus === 'ACCEPTED' || targetStatus === 'READY') {
    if (!isAdmin && !(actorRole === 'restaurant' && isOwningRestaurant)) {
      return {
        allowed: false,
        statusCode: 403,
        code: 'FORBIDDEN',
        message: `Only the owning restaurant or admin can transition order to ${targetStatus}`
      };
    }
    if (paymentStatus !== 'SUCCEEDED') {
      return {
        allowed: false,
        statusCode: 409,
        code: 'PAYMENT_REQUIRED',
        message: `Order cannot transition to ${targetStatus} before payment succeeds`
      };
    }
    return { allowed: true, idempotentNoOp: false };
  }

  if (targetStatus === 'PICKED_UP' || targetStatus === 'DELIVERED') {
    if (!isAdmin && !(actorRole === 'rider' && isAssignedRider)) {
      return {
        allowed: false,
        statusCode: 403,
        code: 'FORBIDDEN',
        message: `Only the assigned rider or admin can mark order ${targetStatus}`
      };
    }
    if (!hasAssignedRider) {
      return {
        allowed: false,
        statusCode: 409,
        code: 'RIDER_NOT_ASSIGNED',
        message: `Order must have an assigned rider before transitioning to ${targetStatus}`
      };
    }
    return { allowed: true, idempotentNoOp: false };
  }

  // targetStatus === 'CANCELLED'
  if (currentStatus === 'PICKED_UP') {
    if (!isAdmin) {
      return {
        allowed: false,
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Only an admin can cancel an order after pickup'
      };
    }
    return { allowed: true, idempotentNoOp: false };
  }

  const canCancelBeforePickup =
    isAdmin ||
    (actorRole === 'customer' && isOwningCustomer) ||
    (actorRole === 'restaurant' && isOwningRestaurant);

  if (!canCancelBeforePickup) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'You are not authorized to cancel this order'
    };
  }

  return { allowed: true, idempotentNoOp: false };
}
