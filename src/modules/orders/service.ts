import crypto from 'crypto';
import { PoolClient } from 'pg';
import { AppError } from '../../common/errors';
import { getPool, withTransaction } from '../../db/pool';
import { AuthActor } from '../auth/jwt';
import { calculateOrderEta } from '../tracking/eta';
import { publishTrackingEvent } from '../tracking/pubsub';
import { evaluateOrderTransition, OrderStatus, PaymentStatus } from './state-machine';

export interface OrderItemInput {
  name: string;
  quantity: number;
  unit_price: number;
}

export interface CreateOrderInput {
  restaurant_id: string;
  items?: OrderItemInput[];
  total?: number;
  currency?: string;
  dropoff: {
    lat: number;
    lng: number;
    address?: string;
  };
}

export interface OrderRow {
  id: string;
  customer_id: string;
  restaurant_id: string;
  rider_id: string | null;
  status: OrderStatus;
  payment_status: PaymentStatus;
  total: string;
  currency: string;
  surge_multiplier: string;
  dropoff_lat: number;
  dropoff_lng: number;
  dropoff_address: string | null;
  promised_eta_at: Date | null;
  current_eta_at: Date | null;
  accepted_at: Date | null;
  ready_at: Date | null;
  picked_up_at: Date | null;
  delivered_at: Date | null;
  cancelled_at: Date | null;
  cancellation_reason: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export function computeOrderRequestHash(customerId: string, input: CreateOrderInput): string {
  const canonical = JSON.stringify({
    customer_id: customerId,
    restaurant_id: input.restaurant_id,
    items: (input.items ?? []).map((i) => ({
      name: i.name,
      quantity: i.quantity,
      unit_price: Number(i.unit_price)
    })),
    total: input.total !== undefined ? Number(input.total) : null,
    currency: input.currency ?? 'INR',
    dropoff: {
      lat: Number(input.dropoff.lat),
      lng: Number(input.dropoff.lng),
      address: input.dropoff.address ?? null
    }
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function computeOrderTotal(input: CreateOrderInput): number {
  if (input.items && input.items.length > 0) {
    const sum = input.items.reduce((acc, item) => acc + item.quantity * item.unit_price, 0);
    return Math.round(sum * 100) / 100;
  }
  if (input.total !== undefined) {
    return Math.round(input.total * 100) / 100;
  }
  throw new AppError(400, 'VALIDATION_ERROR', 'Either items or total must be provided');
}

function serializeOrder(row: OrderRow, items?: OrderItemInput[], etaSeconds?: number | null) {
  return {
    id: row.id,
    status: row.status,
    payment_status: row.payment_status,
    total: Number(row.total),
    currency: row.currency,
    surge_multiplier: Number(row.surge_multiplier),
    customer_id: row.customer_id,
    restaurant_id: row.restaurant_id,
    rider_id: row.rider_id,
    dropoff: {
      lat: row.dropoff_lat,
      lng: row.dropoff_lng,
      address: row.dropoff_address
    },
    ...(items ? { items } : {}),
    promised_eta_at: row.promised_eta_at ? row.promised_eta_at.toISOString() : null,
    current_eta_at: row.current_eta_at ? row.current_eta_at.toISOString() : null,
    eta_seconds: etaSeconds ?? null,
    accepted_at: row.accepted_at ? row.accepted_at.toISOString() : null,
    ready_at: row.ready_at ? row.ready_at.toISOString() : null,
    picked_up_at: row.picked_up_at ? row.picked_up_at.toISOString() : null,
    delivered_at: row.delivered_at ? row.delivered_at.toISOString() : null,
    cancelled_at: row.cancelled_at ? row.cancelled_at.toISOString() : null,
    version: row.version,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString()
  };
}

export async function createOrder(
  actor: AuthActor,
  idempotencyKey: string,
  input: CreateOrderInput
): Promise<{ statusCode: number; body: ReturnType<typeof serializeOrder> }> {
  const customerId = actor.actor_id;
  const requestHash = computeOrderRequestHash(customerId, input);
  const total = computeOrderTotal(input);
  const currency = input.currency ?? 'INR';

  const result = await withTransaction(async (client: PoolClient) => {
    // 1. Acquire idempotency slot atomically
    const insertRes = await client.query<{ id: string }>(
      `INSERT INTO idempotency_keys (customer_id, idempotency_key, request_hash, status)
       VALUES ($1, $2, $3, 'IN_PROGRESS')
       ON CONFLICT (customer_id, idempotency_key) DO NOTHING
       RETURNING id`,
      [customerId, idempotencyKey, requestHash]
    );

    if (insertRes.rows.length === 0) {
      // Lock existing key row so concurrent duplicates wait until creator finishes
      const existingRes = await client.query<{
        id: string;
        request_hash: string;
        status: string;
        response_code: number | null;
        response_body: ReturnType<typeof serializeOrder> | null;
      }>(
        `SELECT id, request_hash, status, response_code, response_body
         FROM idempotency_keys
         WHERE customer_id = $1 AND idempotency_key = $2
         FOR UPDATE`,
        [customerId, idempotencyKey]
      );

      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(500, 'IDEMPOTENCY_STATE_ERROR', 'Failed to resolve idempotency record');
      }
      if (existing.request_hash !== requestHash) {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
          'Idempotency-Key was already used with a different request payload'
        );
      }
      if (existing.status === 'COMPLETED' && existing.response_body) {
        return {
          statusCode: 200,
          body: existing.response_body,
          isNew: false
        };
      }
    }

    // 2. Verify customer & restaurant exist
    const custRes = await client.query('SELECT id FROM customers WHERE id = $1', [customerId]);
    if (custRes.rows.length === 0) {
      throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer profile not found');
    }

    const restRes = await client.query<{
      id: string;
      lat: number;
      lng: number;
      avg_prep_seconds: number;
    }>('SELECT id, lat, lng, avg_prep_seconds FROM restaurants WHERE id = $1', [
      input.restaurant_id
    ]);
    if (restRes.rows.length === 0) {
      throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found');
    }
    const restaurant = restRes.rows[0]!;

    // 3. Compute initial ETA estimate
    const eta = calculateOrderEta({
      orderStatus: 'PLACED',
      acceptedAt: null,
      readyAt: null,
      restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
      dropoffCoords: { lat: input.dropoff.lat, lng: input.dropoff.lng },
      avgPrepSeconds: restaurant.avg_prep_seconds,
      riderCoords: null,
      riderLastSeenAt: null
    });

    // 4. Create order + items + pending payment + initial tracking event
    const orderRes = await client.query<OrderRow>(
      `INSERT INTO orders (
        customer_id, restaurant_id, status, payment_status, total, currency,
        dropoff_lat, dropoff_lng, dropoff_address, promised_eta_at, current_eta_at
      ) VALUES ($1, $2, 'PLACED', 'PENDING', $3, $4, $5, $6, $7, $8, $8)
      RETURNING *`,
      [
        customerId,
        restaurant.id,
        total.toFixed(2),
        currency,
        input.dropoff.lat,
        input.dropoff.lng,
        input.dropoff.address ?? null,
        eta.eta_at ? new Date(eta.eta_at) : null
      ]
    );
    const order = orderRes.rows[0]!;

    const normalizedItems: OrderItemInput[] =
      input.items && input.items.length > 0
        ? input.items
        : [{ name: 'Order Item', quantity: 1, unit_price: total }];

    for (const item of normalizedItems) {
      await client.query(
        `INSERT INTO order_items (order_id, name, quantity, unit_price)
         VALUES ($1, $2, $3, $4)`,
        [order.id, item.name, item.quantity, item.unit_price.toFixed(2)]
      );
    }

    await client.query(
      `INSERT INTO payments (order_id, amount, currency, status)
       VALUES ($1, $2, $3, 'PENDING')`,
      [order.id, total.toFixed(2), currency]
    );

    const payload = serializeOrder(order, normalizedItems, eta.eta_seconds);

    await client.query(
      `INSERT INTO tracking_events (order_id, event_type, payload)
       VALUES ($1, 'order.placed', $2)`,
      [order.id, JSON.stringify({ status: 'PLACED', total, eta_at: payload.current_eta_at })]
    );

    await client.query(
      `UPDATE idempotency_keys
       SET status = 'COMPLETED', order_id = $1, response_code = 201, response_body = $2
       WHERE customer_id = $3 AND idempotency_key = $4`,
      [order.id, JSON.stringify(payload), customerId, idempotencyKey]
    );

    return {
      statusCode: 201,
      body: payload,
      isNew: true
    };
  });

  if (result.isNew) {
    await publishTrackingEvent(result.body.id, 'order.status_changed', {
      status: 'PLACED',
      eta_at: result.body.current_eta_at,
      eta_seconds: result.body.eta_seconds
    });
  }

  return { statusCode: result.statusCode, body: result.body };
}

export async function getOrderById(actor: AuthActor, orderId: string) {
  const pool = getPool();
  const orderRes = await pool.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
  const order = orderRes.rows[0];
  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
  }

  const authorized =
    actor.role === 'admin' ||
    (actor.role === 'customer' && order.customer_id === actor.actor_id) ||
    (actor.role === 'restaurant' && order.restaurant_id === actor.actor_id) ||
    (actor.role === 'rider' && order.rider_id === actor.actor_id);

  if (!authorized) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this order');
  }

  const itemsRes = await pool.query<{ name: string; quantity: number; unit_price: string }>(
    'SELECT name, quantity, unit_price FROM order_items WHERE order_id = $1',
    [orderId]
  );

  const restRes = await pool.query<{ lat: number; lng: number; avg_prep_seconds: number }>(
    'SELECT lat, lng, avg_prep_seconds FROM restaurants WHERE id = $1',
    [order.restaurant_id]
  );
  const restaurant = restRes.rows[0]!;

  let riderCoords: { lat: number; lng: number } | null = null;
  let riderLastSeenAt: Date | null = null;
  if (order.rider_id) {
    const riderRes = await pool.query<{
      current_lat: number | null;
      current_lng: number | null;
      last_seen_at: Date | null;
    }>('SELECT current_lat, current_lng, last_seen_at FROM riders WHERE id = $1', [order.rider_id]);
    const r = riderRes.rows[0];
    if (r && r.current_lat !== null && r.current_lng !== null) {
      riderCoords = { lat: r.current_lat, lng: r.current_lng };
      riderLastSeenAt = r.last_seen_at;
    }
  }

  const eta = calculateOrderEta({
    orderStatus: order.status,
    acceptedAt: order.accepted_at,
    readyAt: order.ready_at,
    restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
    dropoffCoords: { lat: order.dropoff_lat, lng: order.dropoff_lng },
    avgPrepSeconds: restaurant.avg_prep_seconds,
    riderCoords,
    riderLastSeenAt
  });

  const items = itemsRes.rows.map((i) => ({
    name: i.name,
    quantity: i.quantity,
    unit_price: Number(i.unit_price)
  }));

  return serializeOrder(order, items, eta.eta_seconds);
}

export async function transitionOrderStatus(
  actor: AuthActor,
  orderId: string,
  targetStatus: OrderStatus,
  reason?: string,
  onOutboxInserted?: () => void
) {
  const outcome = await withTransaction(async (client: PoolClient) => {
    const orderRes = await client.query<OrderRow>(
      'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
      [orderId]
    );
    const order = orderRes.rows[0];
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    }

    const evaluation = evaluateOrderTransition({
      currentStatus: order.status,
      targetStatus,
      paymentStatus: order.payment_status,
      actorRole: actor.role,
      isOwningCustomer: order.customer_id === actor.actor_id,
      isOwningRestaurant: order.restaurant_id === actor.actor_id,
      isAssignedRider: order.rider_id === actor.actor_id,
      hasAssignedRider: order.rider_id !== null
    });

    if (!evaluation.allowed) {
      throw new AppError(evaluation.statusCode, evaluation.code, evaluation.message);
    }

    if (evaluation.idempotentNoOp) {
      return {
        order,
        changed: false,
        etaSeconds: null as number | null,
        shouldWakeOutbox: false
      };
    }

    const restRes = await client.query<{ lat: number; lng: number; avg_prep_seconds: number }>(
      'SELECT lat, lng, avg_prep_seconds FROM restaurants WHERE id = $1',
      [order.restaurant_id]
    );
    const restaurant = restRes.rows[0]!;

    let riderCoords: { lat: number; lng: number } | null = null;
    let riderLastSeenAt: Date | null = null;
    if (order.rider_id) {
      // Lock rider row if we are modifying assignment / active_deliveries
      const needRiderLock = targetStatus === 'DELIVERED' || targetStatus === 'CANCELLED';
      const riderSql = needRiderLock
        ? 'SELECT current_lat, current_lng, last_seen_at FROM riders WHERE id = $1 FOR UPDATE'
        : 'SELECT current_lat, current_lng, last_seen_at FROM riders WHERE id = $1';
      const rRes = await client.query<{
        current_lat: number | null;
        current_lng: number | null;
        last_seen_at: Date | null;
      }>(riderSql, [order.rider_id]);
      const r = rRes.rows[0];
      if (r && r.current_lat !== null && r.current_lng !== null) {
        riderCoords = { lat: r.current_lat, lng: r.current_lng };
        riderLastSeenAt = r.last_seen_at;
      }
    }

    const now = new Date();
    const eta = calculateOrderEta({
      orderStatus: targetStatus,
      acceptedAt: targetStatus === 'ACCEPTED' ? now : order.accepted_at,
      readyAt: targetStatus === 'READY' ? now : order.ready_at,
      restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
      dropoffCoords: { lat: order.dropoff_lat, lng: order.dropoff_lng },
      avgPrepSeconds: restaurant.avg_prep_seconds,
      riderCoords,
      riderLastSeenAt,
      now
    });

    const timestampCol =
      targetStatus === 'ACCEPTED'
        ? ', accepted_at = NOW()'
        : targetStatus === 'READY'
          ? ', ready_at = NOW()'
          : targetStatus === 'PICKED_UP'
            ? ', picked_up_at = NOW()'
            : targetStatus === 'DELIVERED'
              ? ', delivered_at = NOW()'
              : targetStatus === 'CANCELLED'
                ? ', cancelled_at = NOW(), cancellation_reason = $4'
                : '';

    const updateParams: unknown[] = [targetStatus, eta.eta_at ? new Date(eta.eta_at) : null, orderId];
    if (targetStatus === 'CANCELLED') {
      updateParams.push(reason ?? 'Cancelled by actor');
    }

    const updatedRes = await client.query<OrderRow>(
      `UPDATE orders
       SET status = $1, current_eta_at = $2, version = version + 1, updated_at = NOW() ${timestampCol}
       WHERE id = $3
       RETURNING *`,
      updateParams
    );
    const updatedOrder = updatedRes.rows[0]!;

    // Release rider capacity on DELIVERED or CANCELLED
    if ((targetStatus === 'DELIVERED' || targetStatus === 'CANCELLED') && order.rider_id) {
      const assignStatus = targetStatus === 'DELIVERED' ? 'COMPLETED' : 'CANCELLED';
      const closedAssign = await client.query(
        `UPDATE rider_assignments
         SET status = $1, completed_at = NOW()
         WHERE order_id = $2 AND status = 'ACTIVE'
         RETURNING id`,
        [assignStatus, orderId]
      );
      if (closedAssign.rows.length > 0) {
        await client.query(
          `UPDATE riders
           SET active_deliveries = GREATEST(active_deliveries - 1, 0)
           WHERE id = $1`,
          [order.rider_id]
        );
      }
    }

    if (targetStatus === 'CANCELLED') {
      await client.query(
        `UPDATE rider_offers
         SET status = 'CANCELLED', responded_at = NOW()
         WHERE order_id = $1 AND status = 'PENDING'`,
        [orderId]
      );
    }

    const eventType =
      targetStatus === 'DELIVERED'
        ? 'order.delivered'
        : targetStatus === 'CANCELLED'
          ? 'order.cancelled'
          : 'order.status_changed';

    const trackingRes = await client.query<{ id: string }>(
      `INSERT INTO tracking_events (order_id, event_type, payload)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [
        orderId,
        eventType,
        JSON.stringify({
          from_status: order.status,
          status: targetStatus,
          eta_at: eta.eta_at,
          eta_seconds: eta.eta_seconds,
          reason: reason ?? null
        })
      ]
    );

    let shouldWakeOutbox = false;
    if (targetStatus === 'READY') {
      await client.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('order', $1, 'ORDER_READY', $2)`,
        [
          orderId,
          JSON.stringify({
            order_id: orderId,
            restaurant_id: order.restaurant_id,
            attempt_no: 1,
            excluded_rider_ids: []
          })
        ]
      );
      shouldWakeOutbox = true;
    }

    return {
      order: updatedOrder,
      changed: true,
      eventType,
      trackingEventId: trackingRes.rows[0]!.id,
      etaSeconds: eta.eta_seconds,
      shouldWakeOutbox
    };
  });

  if (outcome.changed) {
    await publishTrackingEvent(
      orderId,
      outcome.eventType!,
      {
        status: outcome.order.status,
        eta_at: outcome.order.current_eta_at ? outcome.order.current_eta_at.toISOString() : null,
        eta_seconds: outcome.etaSeconds
      },
      outcome.trackingEventId
    );
  }

  if (outcome.shouldWakeOutbox && onOutboxInserted) {
    onOutboxInserted();
  }

  return serializeOrder(outcome.order, undefined, outcome.etaSeconds);
}
