import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPool } from '../../src/db/pool';
import { buildSignedWebhook, createTestHarness, TestHarness } from '../helpers/test-context';

describe('Integration: Orders, Idempotency & Option A Payment Webhook', () => {
  let harness: TestHarness;

  beforeAll(async () => {
    harness = await createTestHarness({
      withWorkers: false,
      envOverrides: {
        ENABLE_EVAL_ENDPOINTS: 'true',
        PAYMENT_WEBHOOK_SECRET: 'whsec_aiopen_r2_test'
      }
    });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.close();
  });

  async function seedActors() {
    const res = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: {
        riders: 1,
        restaurants: 1,
        customers: 2,
        near: { lat: 26.8467, lng: 80.9462 },
        rider_capacity: 2
      }
    });
    expect(res.statusCode).toBe(201);
    return res.json() as {
      riders: Array<{ id: string; token: string; capacity: number }>;
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    };
  }

  it('enforces Idempotency-Key on POST /api/orders (same payload replays, diff payload 409)', async () => {
    const actors = await seedActors();
    const customer = actors.customers[0]!;
    const restaurant = actors.restaurants[0]!;

    const missingKey = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${customer.token}` },
      payload: {
        restaurant_id: restaurant.id,
        items: [{ name: 'Pizza', quantity: 1, unit_price: 300 }],
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    expect(missingKey.statusCode).toBe(400);
    expect(missingKey.json().error.code).toBe('MISSING_IDEMPOTENCY_KEY');

    const first = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${customer.token}`,
        'idempotency-key': 'idem-key-1'
      },
      payload: {
        restaurant_id: restaurant.id,
        items: [{ name: 'Pizza', quantity: 1, unit_price: 300 }],
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    expect(first.statusCode).toBe(201);
    const created = first.json();
    expect(created.id).toBeTruthy();
    expect(created.status).toBe('PLACED');
    expect(created.total).toBe(300);

    // Same key, same payload -> returns same order ID, 200 OK
    const replay = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${customer.token}`,
        'idempotency-key': 'idem-key-1'
      },
      payload: {
        restaurant_id: restaurant.id,
        items: [{ name: 'Pizza', quantity: 1, unit_price: 300 }],
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().id).toBe(created.id);

    // Same key, different payload -> 409 conflict
    const mismatch = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${customer.token}`,
        'idempotency-key': 'idem-key-1'
      },
      payload: {
        restaurant_id: restaurant.id,
        items: [{ name: 'Pizza', quantity: 2, unit_price: 300 }],
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    expect(mismatch.statusCode).toBe(409);

    const countRes = await getPool().query('SELECT COUNT(*)::int AS cnt FROM orders');
    expect(countRes.rows[0].cnt).toBe(1);
  });

  it('implements strict Option A payment -> manual restaurant ACCEPTED -> idempotent re-accept -> READY', async () => {
    const actors = await seedActors();
    const customer = actors.customers[0]!;
    const restaurant = actors.restaurants[0]!;

    const orderRes = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${customer.token}`,
        'idempotency-key': 'opt-a-1'
      },
      payload: {
        restaurant_id: restaurant.id,
        items: [{ name: 'Biryani', quantity: 2, unit_price: 150 }],
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    const order = orderRes.json();

    // 1. Restaurant cannot accept before payment succeeds
    const unpaidAccept = await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${restaurant.token}` },
      payload: { status: 'ACCEPTED' }
    });
    expect(unpaidAccept.statusCode).toBe(409);
    expect(unpaidAccept.json().error.code).toBe('PAYMENT_REQUIRED');

    // 2. Forged and stale webhooks rejected
    const forgedWebhook = await harness.app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-signature': `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`
      },
      payload: {
        id: 'evt_forged',
        type: 'payment.succeeded',
        data: { order_id: order.id, amount: 300 }
      }
    });
    expect(forgedWebhook.statusCode).toBe(401);

    const staleBody = {
      id: 'evt_stale',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 300 }
    };
    const staleSigned = buildSignedWebhook(
      staleBody,
      'whsec_aiopen_r2_test',
      Math.floor(Date.now() / 1000) - 999
    );
    const staleWebhook = await harness.app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-signature': staleSigned.signatureHeader
      },
      payload: staleBody
    });
    expect(staleWebhook.statusCode).toBe(401);

    // 3. Wrong amount rejected
    const wrongAmtBody = {
      id: 'evt_wrong_amt',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 100 }
    };
    const wrongAmtSigned = buildSignedWebhook(wrongAmtBody);
    const wrongAmtRes = await harness.app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-signature': wrongAmtSigned.signatureHeader
      },
      payload: wrongAmtBody
    });
    expect(wrongAmtRes.statusCode).toBe(400);

    // 4. Valid signed webhook updates payment_status = SUCCEEDED, leaves status = PLACED
    const validBody = {
      id: 'evt_valid_1',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 300 }
    };
    const validSigned = buildSignedWebhook(validBody);
    const webhookOk = await harness.app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-signature': validSigned.signatureHeader
      },
      payload: validBody
    });
    expect(webhookOk.statusCode).toBe(200);
    expect(webhookOk.json().received).toBe(true);

    // Order MUST still be PLACED (Option A)
    const afterPay = await harness.app.inject({
      method: 'GET',
      url: `/api/orders/${order.id}`,
      headers: { authorization: `Bearer ${customer.token}` }
    });
    expect(afterPay.statusCode).toBe(200);
    expect(afterPay.json().status).toBe('PLACED');
    expect(afterPay.json().payment_status).toBe('SUCCEEDED');

    // Duplicate webhook acknowledged safely without duplicating effects
    const dupWebhook = await harness.app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-signature': validSigned.signatureHeader
      },
      payload: validBody
    });
    expect(dupWebhook.statusCode).toBe(200);
    expect(dupWebhook.json().duplicate).toBe(true);

    // 5. Restaurant explicitly transitions PLACED -> ACCEPTED
    const acceptRes = await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${restaurant.token}` },
      payload: { status: 'ACCEPTED' }
    });
    expect(acceptRes.statusCode).toBe(200);
    expect(acceptRes.json().status).toBe('ACCEPTED');

    // Repeated ACCEPTED by owning restaurant is idempotent
    const repeatAccept = await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${restaurant.token}` },
      payload: { status: 'ACCEPTED' }
    });
    expect(repeatAccept.statusCode).toBe(200);
    expect(repeatAccept.json().status).toBe('ACCEPTED');

    // 6. Restaurant transitions ACCEPTED -> READY -> queues outbox event
    const readyRes = await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${restaurant.token}` },
      payload: { status: 'READY' }
    });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json().status).toBe('READY');

    const outboxRes = await getPool().query(
      `SELECT event_type FROM outbox_events WHERE aggregate_id = $1`,
      [order.id]
    );
    expect(outboxRes.rows.length).toBe(1);
    expect(outboxRes.rows[0].event_type).toBe('ORDER_READY');

    // Cannot accept again after READY
    const lateAccept = await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${restaurant.token}` },
      payload: { status: 'ACCEPTED' }
    });
    expect(lateAccept.statusCode).toBe(409);
  });

  it('marks payment REFUNDED and does not reopen if webhook arrives after cancellation', async () => {
    const actors = await seedActors();
    const customer = actors.customers[0]!;
    const restaurant = actors.restaurants[0]!;

    const orderRes = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${customer.token}`,
        'idempotency-key': 'cancel-before-pay'
      },
      payload: {
        restaurant_id: restaurant.id,
        total: 199,
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    const order = orderRes.json();

    const cancelRes = await harness.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${customer.token}` },
      payload: { status: 'CANCELLED', reason: 'Changed mind' }
    });
    expect(cancelRes.statusCode).toBe(200);

    const payBody = {
      id: 'evt_after_cancel',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 199 }
    };
    const signed = buildSignedWebhook(payBody);
    const webhookRes = await harness.app.inject({
      method: 'POST',
      url: '/api/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-signature': signed.signatureHeader
      },
      payload: payBody
    });
    expect(webhookRes.statusCode).toBe(200);

    const finalOrder = await harness.app.inject({
      method: 'GET',
      url: `/api/orders/${order.id}`,
      headers: { authorization: `Bearer ${customer.token}` }
    });
    expect(finalOrder.json().status).toBe('CANCELLED');
    expect(finalOrder.json().payment_status).toBe('REFUNDED');
  });
});
