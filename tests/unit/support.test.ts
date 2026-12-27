import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { classifyOrderDelay } from '../../src/modules/support/delay-classifier';
import { getPool } from '../../src/db/pool';
import { createTestHarness, TestHarness } from '../helpers/test-context';

describe('Delay Classification Engine (Offline Unit/DB)', () => {
  let harness: TestHarness;

  beforeAll(async () => {
    harness = await createTestHarness({
      withWorkers: false,
      envOverrides: {
        OPENAI_API_KEY: '',
        GEMINI_API_KEY: '',
        ENABLE_EVAL_ENDPOINTS: 'true'
      }
    });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.close();
  });

  it('classifies PAYMENT_DELAY and RIDER_ASSIGNMENT_DELAY from real DB evidence', async () => {
    const evalRes = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: {
        riders: 0,
        restaurants: 1,
        customers: 1,
        near: { lat: 26.8467, lng: 80.9462 }
      }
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
        'idempotency-key': 'delay-test-1'
      },
      payload: {
        restaurant_id: actors.restaurants[0]!.id,
        items: [{ name: 'Thali', quantity: 1, unit_price: 200 }],
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    const order = orderRes.json() as { id: string };

    // Age created_at by 3 minutes with payment still PENDING
    await getPool().query(
      `UPDATE orders SET created_at = NOW() - INTERVAL '3 minutes' WHERE id = $1`,
      [order.id]
    );
    const paymentDelay = await classifyOrderDelay(order.id);
    expect(paymentDelay.category).toBe('PAYMENT_DELAY');

    // Simulate READY with expired offers and no rider assigned
    await getPool().query(
      `UPDATE orders
       SET payment_status = 'SUCCEEDED', status = 'READY', ready_at = NOW() - INTERVAL '90 seconds'
       WHERE id = $1`,
      [order.id]
    );
    const assignDelay = await classifyOrderDelay(order.id);
    expect(assignDelay.category).toBe('RIDER_ASSIGNMENT_DELAY');
  });
});
