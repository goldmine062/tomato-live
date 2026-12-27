import crypto from 'crypto';
import { Pool } from 'pg';

const TARGET_URL = process.env.SIM_TARGET_URL || 'http://127.0.0.1:3000';
const SIM_RIDERS = Number(process.env.SIM_RIDERS || 100);
const SIM_ORDERS = Number(process.env.SIM_ORDERS || 200);
const SIM_RESTAURANTS = Number(process.env.SIM_RESTAURANTS || 15);
const SIM_CUSTOMERS = Number(process.env.SIM_CUSTOMERS || 100);
const SIM_DURATION_SECONDS = Number(process.env.SIM_DURATION_SECONDS || 90);
const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
const DATABASE_URL = process.env.DATABASE_URL;

interface ActorsResponse {
  riders: Array<{ id: string; token: string; capacity: number }>;
  restaurants: Array<{ id: string; token: string }>;
  customers: Array<{ id: string; token: string }>;
}

function signWebhook(body: unknown): { raw: string; header: string } {
  const raw = JSON.stringify(body);
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex');
  return { raw, header: `t=${t},v1=${v1}` };
}

async function apiReq<T>(
  path: string,
  options: { method?: string; token?: string; headers?: Record<string, string>; body?: unknown },
  latencies: number[]
): Promise<{ status: number; data: T }> {
  const start = performance.now();
  const rawBody =
    typeof options.body === 'string'
      ? options.body
      : options.body !== undefined
        ? JSON.stringify(options.body)
        : undefined;

  const headers: Record<string, string> = {
    ...(rawBody !== undefined ? { 'content-type': 'application/json' } : {}),
    ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers ?? {})
  };

  const resp = await fetch(`${TARGET_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: rawBody
  });
  const elapsed = performance.now() - start;
  latencies.push(elapsed);
  const data = (await resp.json().catch(() => ({}))) as T;
  return { status: resp.status, data };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

async function main() {
  console.log(
    `[simulator] Starting against ${TARGET_URL} | riders=${SIM_RIDERS}, orders=${SIM_ORDERS}, window=${SIM_DURATION_SECONDS}s`
  );

  const apiLatencies: number[] = [];
  const locationLatencies: number[] = [];
  const dispatchLatenciesMs: number[] = [];

  const actorsRes = await apiReq<ActorsResponse>(
    '/api/eval/actors',
    {
      method: 'POST',
      body: {
        riders: SIM_RIDERS,
        restaurants: SIM_RESTAURANTS,
        customers: SIM_CUSTOMERS,
        near: { lat: 26.8467, lng: 80.9462 },
        rider_capacity: 2
      }
    },
    apiLatencies
  );

  if (actorsRes.status !== 201) {
    throw new Error(`Failed to seed eval actors: ${actorsRes.status} ${JSON.stringify(actorsRes.data)}`);
  }

  const { riders, restaurants, customers } = actorsRes.data;
  const riderPositions = riders.map((r, i) => ({
    ...r,
    lat: 26.8467 + ((i % 10) - 5) * 0.002,
    lng: 80.9462 + (Math.floor(i / 10) - 5) * 0.002,
    seq: 1
  }));

  let running = true;
  let totalLocationPings = 0;
  let acceptedOrders = 0;
  let deliveredOrders = 0;
  const orderReadyTimestamps = new Map<string, number>();

  // 1. Background 5-second location ping loop for 100 riders (with occasional brief disconnects)
  const locationLoop = (async () => {
    while (running) {
      await Promise.all(
        riderPositions.map(async (r, idx) => {
          // 2% chance a rider skips a ping to simulate realistic transient disconnect
          if (Math.random() < 0.02) return;
          r.lat += (Math.random() - 0.5) * 0.0005;
          r.lng += (Math.random() - 0.5) * 0.0005;
          r.seq += 1;
          const res = await apiReq(
            `/api/riders/${r.id}/location`,
            {
              method: 'POST',
              token: r.token,
              body: {
                lat: Number(r.lat.toFixed(6)),
                lng: Number(r.lng.toFixed(6)),
                seq: r.seq
              }
            },
            locationLatencies
          );
          if (res.status === 202) totalLocationPings++;
          if (idx === 0 && !running) return;
        })
      );
      await new Promise((r) => setTimeout(r, 5000));
    }
  })();

  // 2. Rider offer polling & delivery loop
  const riderOfferLoop = (async () => {
    while (running) {
      await Promise.all(
        riders.map(async (rider) => {
          const offersRes = await apiReq<{ offers: Array<{ offer_id: string; order_id: string }> }>(
            `/api/riders/${rider.id}/offers`,
            { token: rider.token },
            apiLatencies
          );
          for (const offer of offersRes.data.offers ?? []) {
            // 90% acceptance rate to trigger realistic timeout cascades as well
            if (Math.random() < 0.1) continue;
            const acc = await apiReq(
              `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,
              { method: 'POST', token: rider.token },
              apiLatencies
            );
            if (acc.status === 200) {
              acceptedOrders++;
              const readyAt = orderReadyTimestamps.get(offer.order_id);
              if (readyAt) {
                dispatchLatenciesMs.push(Date.now() - readyAt);
              }
              // Pick up and deliver asynchronously after short simulated transit
              setTimeout(async () => {
                await apiReq(
                  `/api/orders/${offer.order_id}/status`,
                  { method: 'POST', token: rider.token, body: { status: 'PICKED_UP' } },
                  apiLatencies
                );
                await new Promise((r) => setTimeout(r, 300));
                const del = await apiReq(
                  `/api/orders/${offer.order_id}/status`,
                  { method: 'POST', token: rider.token, body: { status: 'DELIVERED' } },
                  apiLatencies
                );
                if (del.status === 200) deliveredOrders++;
              }, 200);
            }
          }
        })
      );
      await new Promise((r) => setTimeout(r, 500));
    }
  })();

  // 3. Create SIM_ORDERS distributed across window
  const intervalMs = Math.max(10, Math.floor((SIM_DURATION_SECONDS * 1000 * 0.6) / SIM_ORDERS));
  const createdOrderIds: string[] = [];

  for (let i = 0; i < SIM_ORDERS; i++) {
    const cust = customers[i % customers.length]!;
    const rest = restaurants[i % restaurants.length]!;

    const orderRes = await apiReq<{ id: string; total: number }>(
      '/api/orders',
      {
        method: 'POST',
        token: cust.token,
        headers: { 'idempotency-key': `sim-order-${Date.now()}-${i}` },
        body: {
          restaurant_id: rest.id,
          items: [{ name: 'Combo Meal', quantity: 1, unit_price: 200 + (i % 50) }],
          dropoff: {
            lat: 26.85 + ((i % 20) - 10) * 0.001,
            lng: 80.95 + ((i % 20) - 10) * 0.001
          }
        }
      },
      apiLatencies
    );

    if (orderRes.status === 201 || orderRes.status === 200) {
      const oid = orderRes.data.id;
      createdOrderIds.push(oid);

      const payPayload = {
        id: `evt_sim_${oid}`,
        type: 'payment.succeeded',
        data: { order_id: oid, amount: orderRes.data.total }
      };
      const signed = signWebhook(payPayload);
      await apiReq(
        '/api/payments/webhook',
        {
          method: 'POST',
          headers: { 'x-signature': signed.header },
          body: signed.raw
        },
        apiLatencies
      );

      await apiReq(
        `/api/orders/${oid}/status`,
        { method: 'POST', token: rest.token, body: { status: 'ACCEPTED' } },
        apiLatencies
      );
      orderReadyTimestamps.set(oid, Date.now());
      await apiReq(
        `/api/orders/${oid}/status`,
        { method: 'POST', token: rest.token, body: { status: 'READY' } },
        apiLatencies
      );
    }

    if (i % 25 === 0) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  // Allow remaining offers & deliveries to settle
  const settleDeadline = Date.now() + 25000;
  while (Date.now() < settleDeadline && deliveredOrders < createdOrderIds.length) {
    await new Promise((r) => setTimeout(r, 500));
  }

  running = false;
  await Promise.all([locationLoop, riderOfferLoop]);

  // Verify zero double assignments & zero capacity violations in DB if DATABASE_URL available
  let doubleAssignments = 0;
  let capacityViolations = 0;
  if (DATABASE_URL) {
    const pool = new Pool({ connectionString: DATABASE_URL });
    const dbl = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM (
         SELECT order_id FROM rider_assignments
         WHERE status IN ('ACTIVE', 'COMPLETED')
         GROUP BY order_id HAVING COUNT(*) > 1
       ) sub`
    );
    const cap = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM riders WHERE active_deliveries > capacity OR active_deliveries < 0`
    );
    doubleAssignments = dbl.rows[0]?.cnt ?? 0;
    capacityViolations = cap.rows[0]?.cnt ?? 0;
    await pool.end();
  }

  const summary = {
    orders_created: createdOrderIds.length,
    orders_assigned: acceptedOrders,
    orders_delivered: deliveredOrders,
    assignment_success_rate_pct: Number(
      ((acceptedOrders / Math.max(1, createdOrderIds.length)) * 100).toFixed(2)
    ),
    double_assignments: doubleAssignments,
    capacity_violations: capacityViolations,
    total_location_pings: totalLocationPings,
    api_latency_p50_ms: percentile(apiLatencies, 50),
    api_latency_p95_ms: percentile(apiLatencies, 95),
    location_latency_p95_ms: percentile(locationLatencies, 95),
    dispatch_latency_p50_ms: percentile(dispatchLatenciesMs, 50),
    dispatch_latency_p95_ms: percentile(dispatchLatenciesMs, 95)
  };

  console.log('[simulator] Results:', JSON.stringify(summary, null, 2));

  if (doubleAssignments !== 0 || capacityViolations !== 0) {
    throw new Error('INVARIANT VIOLATION DETECTED IN SIMULATOR');
  }
}

main().catch((err) => {
  console.error('[simulator] Failed:', err);
  process.exit(1);
});
