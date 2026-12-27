import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetConfigCache } from '../../src/config/env';
import { buildSignedWebhook, createTestHarness, TestHarness } from '../helpers/test-context';

describe('Integration: Auth, Eval Hook Guard, OpenAPI /docs & Offline AI Support', () => {
  let harness: TestHarness;

  beforeAll(async () => {
    harness = await createTestHarness({
      withWorkers: false,
      envOverrides: {
        ENABLE_EVAL_ENDPOINTS: 'true',
        PAYMENT_WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
        OPENAI_API_KEY: '',
        GEMINI_API_KEY: ''
      }
    });
  });

  beforeEach(async () => {
    await harness.reset();
    process.env.ENABLE_EVAL_ENDPOINTS = 'true';
    resetConfigCache();
  });

  afterAll(async () => {
    await harness.close();
  });

  it('serves OpenAPI docs at /docs and /docs/json', async () => {
    const uiRes = await harness.app.inject({ method: 'GET', url: '/docs' });
    expect([200, 302]).toContain(uiRes.statusCode);

    const jsonRes = await harness.app.inject({ method: 'GET', url: '/docs/json' });
    expect(jsonRes.statusCode).toBe(200);
    const spec = jsonRes.json();
    expect(spec.openapi).toBeTruthy();
    expect(spec.paths['/api/orders']).toBeTruthy();
  });

  it('disables POST /api/eval/actors when ENABLE_EVAL_ENDPOINTS is false', async () => {
    process.env.ENABLE_EVAL_ENDPOINTS = 'false';
    resetConfigCache();

    const res = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: {
        riders: 1,
        restaurants: 1,
        customers: 1,
        near: { lat: 26.8467, lng: 80.9462 }
      }
    });
    expect(res.statusCode).toBe(404);
  });

  it('answers support queries offline via deterministic grounded tools and blocks IDOR', async () => {
    const evalRes = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: {
        riders: 1,
        restaurants: 1,
        customers: 2,
        near: { lat: 26.8467, lng: 80.9462 }
      }
    });
    const actors = evalRes.json() as {
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    };

    const owner = actors.customers[0]!;
    const intruder = actors.customers[1]!;

    const orderRes = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${owner.token}`,
        'idempotency-key': 'ai-supp-1'
      },
      payload: {
        restaurant_id: actors.restaurants[0]!.id,
        total: 150,
        dropoff: { lat: 26.855, lng: 80.955 }
      }
    });
    const order = orderRes.json() as { id: string; total: number };

    // Intruder cannot query owner's order via AI support
    const idorRes = await harness.app.inject({
      method: 'POST',
      url: '/api/support/ask',
      headers: { authorization: `Bearer ${intruder.token}` },
      payload: { order_id: order.id, question: 'Where is my order?' }
    });
    expect(idorRes.statusCode).toBe(403);

    // Pay & accept so status becomes ACCEPTED
    const payBody = {
      id: 'evt_ai_1',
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

    const askRes = await harness.app.inject({
      method: 'POST',
      url: '/api/support/ask',
      headers: { authorization: `Bearer ${owner.token}` },
      payload: { order_id: order.id, question: 'Where is my order and why is it late?' }
    });
    expect(askRes.statusCode).toBe(200);
    const body = askRes.json();
    expect(body.provider).toBe('deterministic');
    expect(body.order_status).toBe('ACCEPTED');
    expect(body.answer).toContain('ACCEPTED');
    expect(body.tools_used).toContain('get_order_status');
    expect(body.delay_classification.category).toBeTruthy();
  });
});
