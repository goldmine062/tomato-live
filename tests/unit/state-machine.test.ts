import { describe, expect, it } from 'vitest';
import {
  evaluateOrderTransition,
  OrderStatus
} from '../../src/modules/orders/state-machine';

const ALL_STATUSES: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'READY',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED'
];

describe('Order State Machine (Option A)', () => {
  it('allows full happy-path lifecycle when paid and properly owned', () => {
    expect(
      evaluateOrderTransition({
        currentStatus: 'PLACED',
        targetStatus: 'ACCEPTED',
        paymentStatus: 'SUCCEEDED',
        actorRole: 'restaurant',
        isOwningCustomer: false,
        isOwningRestaurant: true,
        isAssignedRider: false,
        hasAssignedRider: false
      })
    ).toEqual({ allowed: true, idempotentNoOp: false });

    expect(
      evaluateOrderTransition({
        currentStatus: 'ACCEPTED',
        targetStatus: 'READY',
        paymentStatus: 'SUCCEEDED',
        actorRole: 'restaurant',
        isOwningCustomer: false,
        isOwningRestaurant: true,
        isAssignedRider: false,
        hasAssignedRider: false
      })
    ).toEqual({ allowed: true, idempotentNoOp: false });

    expect(
      evaluateOrderTransition({
        currentStatus: 'READY',
        targetStatus: 'PICKED_UP',
        paymentStatus: 'SUCCEEDED',
        actorRole: 'rider',
        isOwningCustomer: false,
        isOwningRestaurant: false,
        isAssignedRider: true,
        hasAssignedRider: true
      })
    ).toEqual({ allowed: true, idempotentNoOp: false });

    expect(
      evaluateOrderTransition({
        currentStatus: 'PICKED_UP',
        targetStatus: 'DELIVERED',
        paymentStatus: 'SUCCEEDED',
        actorRole: 'rider',
        isOwningCustomer: false,
        isOwningRestaurant: false,
        isAssignedRider: true,
        hasAssignedRider: true
      })
    ).toEqual({ allowed: true, idempotentNoOp: false });
  });

  it('rejects PLACED -> ACCEPTED before payment succeeds', () => {
    const res = evaluateOrderTransition({
      currentStatus: 'PLACED',
      targetStatus: 'ACCEPTED',
      paymentStatus: 'PENDING',
      actorRole: 'restaurant',
      isOwningCustomer: false,
      isOwningRestaurant: true,
      isAssignedRider: false,
      hasAssignedRider: false
    });
    expect(res.allowed).toBe(false);
    if (!res.allowed) {
      expect(res.code).toBe('PAYMENT_REQUIRED');
      expect(res.statusCode).toBe(409);
    }
  });

  it('treats repeated ACCEPTED -> ACCEPTED by owning restaurant as idempotent', () => {
    const res = evaluateOrderTransition({
      currentStatus: 'ACCEPTED',
      targetStatus: 'ACCEPTED',
      paymentStatus: 'SUCCEEDED',
      actorRole: 'restaurant',
      isOwningCustomer: false,
      isOwningRestaurant: true,
      isAssignedRider: false,
      hasAssignedRider: false
    });
    expect(res).toEqual({ allowed: true, idempotentNoOp: true });
  });

  it('rejects all illegal transitions across terminal and skipped states', () => {
    const illegalPairs: Array<[OrderStatus, OrderStatus]> = [
      ['PLACED', 'READY'],
      ['PLACED', 'PICKED_UP'],
      ['PLACED', 'DELIVERED'],
      ['ACCEPTED', 'PICKED_UP'],
      ['ACCEPTED', 'DELIVERED'],
      ['READY', 'ACCEPTED'],
      ['READY', 'DELIVERED'],
      ['PICKED_UP', 'ACCEPTED'],
      ['PICKED_UP', 'READY'],
      ...ALL_STATUSES.map((s): [OrderStatus, OrderStatus] => ['DELIVERED', s]),
      ...ALL_STATUSES.map((s): [OrderStatus, OrderStatus] => ['CANCELLED', s])
    ];

    for (const [from, to] of illegalPairs) {
      const res = evaluateOrderTransition({
        currentStatus: from,
        targetStatus: to,
        paymentStatus: 'SUCCEEDED',
        actorRole: 'admin',
        isOwningCustomer: true,
        isOwningRestaurant: true,
        isAssignedRider: true,
        hasAssignedRider: true
      });
      expect(res.allowed).toBe(false);
    }
  });

  it('enforces cancellation permissions before vs after pickup', () => {
    // Customer can cancel PLACED / ACCEPTED / READY
    for (const status of ['PLACED', 'ACCEPTED', 'READY'] as OrderStatus[]) {
      const res = evaluateOrderTransition({
        currentStatus: status,
        targetStatus: 'CANCELLED',
        paymentStatus: 'SUCCEEDED',
        actorRole: 'customer',
        isOwningCustomer: true,
        isOwningRestaurant: false,
        isAssignedRider: false,
        hasAssignedRider: false
      });
      expect(res.allowed).toBe(true);
    }

    // Customer cannot cancel PICKED_UP
    const postPickup = evaluateOrderTransition({
      currentStatus: 'PICKED_UP',
      targetStatus: 'CANCELLED',
      paymentStatus: 'SUCCEEDED',
      actorRole: 'customer',
      isOwningCustomer: true,
      isOwningRestaurant: false,
      isAssignedRider: false,
      hasAssignedRider: true
    });
    expect(postPickup.allowed).toBe(false);
  });
});
