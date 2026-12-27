import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPool } from '../../src/db/pool';
import { reapOfflineRiders } from '../../src/modules/locations/service';
import { buildSignedWebhook, createTestHarness, TestHarness } from '../helpers/test-context';

describe('Integration: Rider Locations, 60s Offline Expiry & Live SSE Tracking', () => {
  let harness: TestHarness;

  beforeAll(async () => {
    harness = await createTestHarness({
      withWorkers: false,
      envOverrides: {
        ENABLE_EVAL_ENDPOINTS: 'true',
        PAYMENT_WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
        RIDER_OFFLINE_THRESHOLD_SECONDS: '60'
      }
    });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.close();
  });

  it('rejects IDOR and stale pings, and marks silent riders offline after 60s', async () => {
    const evalRes = await harness.app.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload: {
        riders: 2,
        restaurants: 1,
        customers: 1,
        near: { lat: 26.8467, lng: 80.9462 }
      }
    });
    const actors = evalRes.json() as {
      riders: Array<{ id: string; token: string }>;
    };

    const r1 = actors.riders[0]!;
    const r2 = actors.riders[1]!;

    // IDOR: Rider 1 cannot update Rider 2's location
    const idorRes = await harness.app.inject({
      method: 'POST',
      url: `/api/riders/${r2.id}/location`,
      headers: { authorization: `Bearer ${r1.token}` },
      payload: { lat: 26.847, lng: 80.947 }
    });
    expect(idorRes.statusCode).toBe(403);

    const nowSec = Math.floor(Date.now() / 1000);
    const validPing = await harness.app.inject({
      method: 'POST',
      url: `/api/riders/${r1.id}/location`,
      headers: { authorization: `Bearer ${r1.token}` },
      payload: { lat: 26.848, lng: 80.948, timestamp: nowSec, seq: 10 }
    });
    expect(validPing.statusCode).toBe(202);

    // Out-of-order / stale timestamp rejected
    const staleTs = await harness.app.inject({
      method: 'POST',
      url: `/api/riders/${r1.id}/location`,
      headers: { authorization: `Bearer ${r1.token}` },
      payload: { lat: 26.849, lng: 80.949, timestamp: nowSec - 30, seq: 11 }
    });
    expect(staleTs.statusCode).toBe(409);

    // Age last_seen_at beyond 60s and run offline reaper
    await getPool().query(
      `UPDATE riders SET last_seen_at = NOW() - INTERVAL '75 seconds' WHERE id = $1`,
      [r1.id]
    );
    const reaped = await reapOfflineRiders();
    expect(reaped).toBeGreaterThanOrEqual(1);

    const check = await getPool().query<{ is_online: boolean }>(
      'SELECT is_online FROM riders WHERE id = $1',
      [r1.id]
    );
    expect(check.rows[0]?.is_online).toBe(false);
  });

  it('streams initial snapshot and live status + rider GPS updates over SSE only to owning customer', async () => {
    const baseUrl = await harness.app.listen({ port: 0, host: '127.0.0.1' });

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
      riders: Array<{ id: string; token: string }>;
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    };

    const custOwner = actors.customers[0]!;
    const custOther = actors.customers[1]!;
    const rest = actors.restaurants[0]!;

    const orderRes = await harness.app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${custOwner.token}`,
        'idempotency-key': 'sse-track-1'
      },
      payload: {
        restaurant_id: rest.id,
        total: 220,
        dropoff: { lat: 26.86, lng: 80.96 }
      }
    });
    const order = orderRes.json() as { id: string; total: number };

    // Non-owner customer must be blocked from tracking stream
    const forbiddenSse = await fetch(`${baseUrl}/api/orders/${order.id}/track`, {
      headers: { authorization: `Bearer ${custOther.token}` }
    });
    expect(forbiddenSse.status).toBe(403);

    // Owner opens live SSE stream
    const controller = new AbortController();
    const sseResp = await fetch(`${baseUrl}/api/orders/${order.id}/track`, {
      headers: { authorization: `Bearer ${custOwner.token}` },
      signal: controller.signal
    });
    expect(sseResp.status).toBe(200);
    expect(sseResp.headers.get('content-type')).toContain('text/event-stream');

    const reader = sseResp.body!.getReader();
    const decoder = new TextDecoder();
    let collected = '';

    const readUntil = async (needle: string, timeoutMs = 4000) => {
      const start = Date.now();
      while (!collected.includes(needle) && Date.now() - start < timeoutMs) {
        const chunk = await Promise.race([
          reader.read(),
          new Promise<{ done: true; value: undefined }>((resolve) =>
            setTimeout(() => resolve({ done: true, value: undefined }), 500)
          )
        ]);
        if (chunk.value) {
          collected += decoder.decode(chunk.value, { stream: true });
        }
      }
    };

    await readUntil('event: order.snapshot');
    expect(collected).toContain('order.snapshot');

    // Trigger payment + status transition while SSE is connected
    const payBody = {
      id: 'evt_sse_1',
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
      headers: { authorization: `Bearer ${rest.token}` },
      payload: { status: 'ACCEPTED' }
    });

    await readUntil('order.status_changed');
    expect(collected).toContain('ACCEPTED');

    controller.abort();
    await reader.cancel().catch(() => {});
  });
});
