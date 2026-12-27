import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPool } from '../../src/db/pool';
import {
  dispatchOrderAttempt,
  sweepExpiredOffers
} from '../../src/modules/dispatch/service';
import { buildSignedWebhook, createTestHarness, TestHarness } from '../helpers/test-context';

describe('Concurrency & Race-Condition Invariant Suite (G1)', () => {
  let harness: TestHarness;

  beforeAll(async () => {
    harness = await createTestHarness({
      withWorkers: false,
      envOverrides: {
        ENABLE_EVAL_ENDPOINTS: 'true',
        PAYMENT_WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
        RATE_LIMIT_MAX_RPM: '5000',
        DISPATCH_OFFER_TTL_SECONDS: '30'
      }
    });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.close();
  });

  async function seedAndReadyOrder(options?: {
    riders?: number;
    riderCapacity?: number;
    idempotencyKey?: string;
  }) {
    const evalRes = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: {
        riders: options?.riders ?? 2,
        restaurants: 1,
        customers: 1,
        near: { lat: 26.8467, lng: 80.9462 },
        rider_capacity: options?.riderCapacity ?? 2
      }
    });
    const actors = evalRes.json() as {
      riders: Array<{ id: string; token: string; capacity: number }>;
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    };

    const orderRes = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${actors.customers[0]!.token}`,
        'idempotency-key': options?.idempotencyKey ?? `race-${Math.random()}`
      },
      payload: {
        restaurant_id: actors.restaurants[0]!.id,
        total: 250,
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    const order = orderRes.json() as { id: string; total: number };

    const payBody = {
      id: `evt_${order.id}`,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: order.total }
    };
    const signed = buildSignedWebhook(payBody);
    await harness.app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: { 'content-type': 'application/json', 'x-signature': signed.signatureHeader },
      payload: payBody
    });
    await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${actors.restaurants[0]!.token}` },
      payload: { status: 'ACCEPTED' }
    });
    await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${actors.restaurants[0]!.token}` },
      payload: { status: 'READY' }
    });

    return { actors, order };
  }

  it('1 & 6. Two workers or duplicate queue deliveries dispatching same order create at most 1 pending offer', async () => {
    const { order } = await seedAndReadyOrder({ riders: 3 });

    const results = await Promise.all([
      dispatchOrderAttempt({ order_id: order.id, attempt_no: 1, excluded_rider_ids: [] }),
      dispatchOrderAttempt({ order_id: order.id, attempt_no: 1, excluded_rider_ids: [] }),
      dispatchOrderAttempt({ order_id: order.id, attempt_no: 1, excluded_rider_ids: [] }),
      dispatchOrderAttempt({ order_id: order.id, attempt_no: 2, excluded_rider_ids: [] })
    ]);

    const createdOffers = results.filter((r) => r.action === 'OFFER_CREATED');
    expect(createdOffers.length).toBe(1);

    const dbOffers = await getPool().query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM rider_offers WHERE order_id = $1 AND status = 'PENDING'`,
      [order.id]
    );
    expect(dbOffers.rows[0]?.cnt).toBe(1);
  });

  it('2. Two concurrent accept requests for the same offer result in exactly 1 winner and 1 assignment', async () => {
    const { actors, order } = await seedAndReadyOrder({ riders: 1 });
    const rider = actors.riders[0]!;

    const dispatchRes = await dispatchOrderAttempt({
      order_id: order.id,
      attempt_no: 1,
      excluded_rider_ids: []
    });
    expect(dispatchRes.action).toBe('OFFER_CREATED');

    const [resA, resB] = await Promise.all([
      harness.app.inject({
        method: 'POST',
        url: `/api/riders/${rider.id}/offers/${dispatchRes.offerId}/accept`,
        headers: { authorization: `Bearer ${rider.token}` }
      }),
      harness.app.inject({
        method: 'POST',
        url: `/api/riders/${rider.id}/offers/${dispatchRes.offerId}/accept`,
        headers: { authorization: `Bearer ${rider.token}` }
      })
    ]);

    const statuses = [resA.statusCode, resB.statusCode].sort();
    expect(statuses).toEqual([200, 409]);

    const assignCnt = await getPool().query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM rider_assignments WHERE order_id = $1 AND status = 'ACTIVE'`,
      [order.id]
    );
    expect(assignCnt.rows[0]?.cnt).toBe(1);
  });

  it('3 & 4. One rider accepting two offers concurrently with capacity=1 or last remaining capacity never exceeds capacity', async () => {
    const evalRes = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: {
        riders: 1,
        restaurants: 1,
        customers: 1,
        near: { lat: 26.8467, lng: 80.9462 },
        rider_capacity: 2
      }
    });
    const actors = evalRes.json() as {
      riders: Array<{ id: string; token: string }>;
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    };
    const rider = actors.riders[0]!;
    const rest = actors.restaurants[0]!;
    const cust = actors.customers[0]!;

    // Create 3 READY orders
    const orderIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const oRes = await harness.app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: {
          authorization: `Bearer ${cust.token}`,
          'idempotency-key': `cap-race-${i}`
        },
        payload: {
          restaurant_id: rest.id,
          total: 100 + i,
          dropoff: { lat: 26.85, lng: 80.95 }
        }
      });
      const o = oRes.json() as { id: string; total: number };
      const payBody = {
        id: `evt_cap_${i}`,
        type: 'payment.succeeded',
        data: { order_id: o.id, amount: o.total }
      };
      const signed = buildSignedWebhook(payBody);
      await harness.app.inject({
        method: 'POST',
        url: '/api/payments/webhook',
        headers: { 'content-type': 'application/json', 'x-signature': signed.signatureHeader },
        payload: payBody
      });
      await harness.app.inject({
        method: 'POST',
        url: `/api/orders/${o.id}/status`,
        headers: { authorization: `Bearer ${rest.token}` },
        payload: { status: 'ACCEPTED' }
      });
      await harness.app.inject({
        method: 'POST',
        url: `/api/orders/${o.id}/status`,
        headers: { authorization: `Bearer ${rest.token}` },
        payload: { status: 'READY' }
      });
      orderIds.push(o.id);
    }

    // Create pending offers for all 3 orders targeting the same rider
    const offers: string[] = [];
    for (const oid of orderIds) {
      const d = await dispatchOrderAttempt({
        order_id: oid,
        attempt_no: 1,
        excluded_rider_ids: []
      });
      expect(d.action).toBe('OFFER_CREATED');
      offers.push(d.offerId!);
    }

    // All 3 accept concurrently against capacity=2
    const responses = await Promise.all(
      offers.map((offerId) =>
        harness.app.inject({
          method: 'POST',
          url: `/api/riders/${rider.id}/offers/${offerId}/accept`,
          headers: { authorization: `Bearer ${rider.token}` }
        })
      )
    );

    const okCount = responses.filter((r) => r.statusCode === 200).length;
    const capRejectedCount = responses.filter((r) => r.statusCode === 409).length;
    expect(okCount).toBe(2);
    expect(capRejectedCount).toBe(1);

    const riderRow = await getPool().query<{ active_deliveries: number; capacity: number }>(
      'SELECT active_deliveries, capacity FROM riders WHERE id = $1',
      [rider.id]
    );
    expect(riderRow.rows[0]?.active_deliveries).toBe(2);
    expect(riderRow.rows[0]!.active_deliveries).toBeLessThanOrEqual(riderRow.rows[0]!.capacity);
  });

  it('5 & 7. Rejects late acceptance after timeout and recovers crashed-worker expired offers', async () => {
    const { actors, order } = await seedAndReadyOrder({ riders: 2 });

    const d = await dispatchOrderAttempt({
      order_id: order.id,
      attempt_no: 1,
      excluded_rider_ids: []
    });
    expect(d.action).toBe('OFFER_CREATED');

    // Force offer expiration in DB (simulates t > 30s before timeout job ran)
    await getPool().query(
      `UPDATE rider_offers SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`,
      [d.offerId]
    );

    // Late accept returns 410 OFFER_EXPIRED
    const offeredRider = actors.riders.find((r) => r.id === d.riderId)!;
    const lateAccept = await harness.app.inject({
      method: 'POST',
      url: `/api/riders/${offeredRider.id}/offers/${d.offerId}/accept`,
      headers: { authorization: `Bearer ${offeredRider.token}` }
    });
    expect(lateAccept.statusCode).toBe(410);
    expect(lateAccept.json().error.code).toBe('OFFER_EXPIRED');

    // Next attempt offers to the other rider; simulate worker crash before timeout job runs
    const d2 = await dispatchOrderAttempt({
      order_id: order.id,
      attempt_no: 2,
      excluded_rider_ids: [offeredRider.id]
    });
    expect(d2.action).toBe('OFFER_CREATED');
    expect(d2.riderId).not.toBe(offeredRider.id);

    await getPool().query(
      `UPDATE rider_offers SET expires_at = NOW() - INTERVAL '5 seconds' WHERE id = $1`,
      [d2.offerId]
    );
    const swept = await sweepExpiredOffers();
    expect(swept.some((r) => r.order_id === order.id)).toBe(true);
  });

  it('8. Concurrent duplicate payment webhooks process exactly once', async () => {
    const evalRes = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: { riders: 0, restaurants: 1, customers: 1, near: { lat: 26.8467, lng: 80.9462 } }
    });
    const actors = evalRes.json() as {
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    };

    const orderRes = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${actors.customers[0]!.token}`,
        'idempotency-key': 'dup-webhook-race'
      },
      payload: {
        restaurant_id: actors.restaurants[0]!.id,
        total: 420,
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    const order = orderRes.json() as { id: string; total: number };

    const body = {
      id: 'evt_concurrent_1',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 420 }
    };
    const signed = buildSignedWebhook(body);

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        harness.app.inject({
          method: 'POST',
          url: '/api/payments/webhook',
          headers: { 'content-type': 'application/json', 'x-signature': signed.signatureHeader },
          payload: body
        })
      )
    );

    expect(responses.every((r) => r.statusCode === 200)).toBe(true);

    const evtCount = await getPool().query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM payment_webhook_events WHERE event_id = 'evt_concurrent_1'`
    );
    expect(evtCount.rows[0]?.cnt).toBe(1);

    const trackCount = await getPool().query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM tracking_events WHERE order_id = $1 AND event_type = 'order.payment_succeeded'`,
      [order.id]
    );
    expect(trackCount.rows[0]?.cnt).toBe(1);
  });

  it('9. Concurrent POST /api/orders with same Idempotency-Key creates exactly 1 order', async () => {
    const evalRes = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: { riders: 0, restaurants: 1, customers: 1, near: { lat: 26.8467, lng: 80.9462 } }
    });
    const actors = evalRes.json() as {
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    };

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        harness.app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: {
            authorization: `Bearer ${actors.customers[0]!.token}`,
            'idempotency-key': 'concurrent-order-key'
          },
          payload: {
            restaurant_id: actors.restaurants[0]!.id,
            items: [{ name: 'Burger', quantity: 2, unit_price: 125 }],
            dropoff: { lat: 26.855, lng: 80.955 }
          }
        })
      )
    );

    expect(responses.every((r) => r.statusCode === 200 || r.statusCode === 201)).toBe(true);
    const uniqueOrderIds = new Set(responses.map((r) => (r.json() as { id: string }).id));
    expect(uniqueOrderIds.size).toBe(1);

    const dbOrders = await getPool().query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM orders');
    expect(dbOrders.rows[0]?.cnt).toBe(1);
  });
});
