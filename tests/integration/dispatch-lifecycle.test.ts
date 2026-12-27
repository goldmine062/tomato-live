import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPool } from '../../src/db/pool';
import { buildSignedWebhook, createTestHarness, TestHarness } from '../helpers/test-context';

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs = 8000, intervalMs = 100): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val !== null) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms`);
}

describe('Integration: Async Dispatch, 30s Timeout Cascade & Delivery Lifecycle', () => {
  let harness: TestHarness;

  beforeAll(async () => {
    harness = await createTestHarness({
      withWorkers: true,
      envOverrides: {
        ENABLE_EVAL_ENDPOINTS: 'true',
        PAYMENT_WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
        DISPATCH_OFFER_TTL_SECONDS: '2'
      }
    });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    if (harness) {
      await harness.close();
    }
  });

  it('dispatches READY order asynchronously, accepts offer, delivers, and releases capacity', async () => {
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
    const restaurant = actors.restaurants[0]!;
    const customer = actors.customers[0]!;

    const orderRes = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${customer.token}`,
        'idempotency-key': 'disp-e2e-1'
      },
      payload: {
        restaurant_id: restaurant.id,
        items: [{ name: 'Paneer Bowl', quantity: 1, unit_price: 250 }],
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    const order = orderRes.json() as { id: string; total: number };

    const payBody = {
      id: 'evt_disp_1',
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
      headers: { authorization: `Bearer ${restaurant.token}` },
      payload: { status: 'ACCEPTED' }
    });

    await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${restaurant.token}` },
      payload: { status: 'READY' }
    });

    // Wait for async dispatch worker to create offer
    const offer = await waitFor(async () => {
      const res = await harness.app.inject({
        method: 'GET',
        url: `/api/riders/${rider.id}/offers`,
        headers: { authorization: `Bearer ${rider.token}` }
      });
      const data = res.json() as { offers: Array<{ offer_id: string; order_id: string }> };
      return data.offers[0] ?? null;
    });

    expect(offer.order_id).toBe(order.id);

    const acceptRes = await harness.app.inject({
      method: 'POST',
      url: `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,
      headers: { authorization: `Bearer ${rider.token}` }
    });
    expect(acceptRes.statusCode).toBe(200);
    expect(acceptRes.json().status).toBe('ACCEPTED');

    const riderRowMid = await getPool().query<{ active_deliveries: number }>(
      'SELECT active_deliveries FROM riders WHERE id = $1',
      [rider.id]
    );
    expect(riderRowMid.rows[0]?.active_deliveries).toBe(1);

    const pickupRes = await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${rider.token}` },
      payload: { status: 'PICKED_UP' }
    });
    expect(pickupRes.statusCode).toBe(200);
    expect(pickupRes.json().status).toBe('PICKED_UP');

    const deliverRes = await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${rider.token}` },
      payload: { status: 'DELIVERED' }
    });
    expect(deliverRes.statusCode).toBe(200);
    expect(deliverRes.json().status).toBe('DELIVERED');

    const riderRowEnd = await getPool().query<{ active_deliveries: number }>(
      'SELECT active_deliveries FROM riders WHERE id = $1',
      [rider.id]
    );
    expect(riderRowEnd.rows[0]?.active_deliveries).toBe(0);
  });

  it('cascades offer to next nearest rider after offer TTL expiration', async () => {
    const evalRes = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: {
        riders: 2,
        restaurants: 1,
        customers: 1,
        near: { lat: 26.8467, lng: 80.9462 },
        rider_capacity: 1
      }
    });
    const actors = evalRes.json() as {
      riders: Array<{ id: string; token: string }>;
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    };

    const orderRes = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${actors.customers[0]!.token}`,
        'idempotency-key': 'cascade-1'
      },
      payload: {
        restaurant_id: actors.restaurants[0]!.id,
        total: 180,
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    const order = orderRes.json() as { id: string; total: number };

    const payBody = {
      id: 'evt_cascade_1',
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

    // Wait for first rider to get offer, let it expire (2s TTL), then second rider receives offer
    const firstOfferedRiderId = await waitFor(async () => {
      for (const r of actors.riders) {
        const res = await harness.app.inject({
          method: 'GET',
          url: `/api/riders/${r.id}/offers`,
          headers: { authorization: `Bearer ${r.token}` }
        });
        const offers = (res.json() as { offers: Array<{ offer_id: string }> }).offers;
        if (offers.length > 0) return r.id;
      }
      return null;
    });

    const secondRider = actors.riders.find((r) => r.id !== firstOfferedRiderId)!;
    const secondOffer = await waitFor(async () => {
      const res = await harness.app.inject({
        method: 'GET',
        url: `/api/riders/${secondRider.id}/offers`,
        headers: { authorization: `Bearer ${secondRider.token}` }
      });
      const offers = (res.json() as { offers: Array<{ offer_id: string; order_id: string }> }).offers;
      return offers[0] ?? null;
    }, 10000);

    expect(secondOffer.order_id).toBe(order.id);
    const acceptSecond = await harness.app.inject({
      method: 'POST',
      url: `/api/riders/${secondRider.id}/offers/${secondOffer.offer_id}/accept`,
      headers: { authorization: `Bearer ${secondRider.token}` }
    });
    expect(acceptSecond.statusCode).toBe(200);
  });
});
