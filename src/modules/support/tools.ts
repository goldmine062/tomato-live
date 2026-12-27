import { getPool } from '../../db/pool';
import { calculateOrderEta } from '../tracking/eta';
import { classifyOrderDelay } from './delay-classifier';

export async function getOrderStatusTool(orderId: string) {
  const pool = getPool();
  const res = await pool.query<{
    id: string;
    status: string;
    payment_status: string;
    total: string;
    currency: string;
    rider_id: string | null;
    created_at: Date;
    accepted_at: Date | null;
    ready_at: Date | null;
    picked_up_at: Date | null;
    delivered_at: Date | null;
    cancelled_at: Date | null;
  }>(
    `SELECT id, status, payment_status, total, currency, rider_id,
            created_at, accepted_at, ready_at, picked_up_at, delivered_at, cancelled_at
     FROM orders WHERE id = $1`,
    [orderId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    order_id: row.id,
    status: row.status,
    payment_status: row.payment_status,
    total: Number(row.total),
    currency: row.currency,
    rider_assigned: row.rider_id !== null,
    rider_id: row.rider_id,
    timestamps: {
      created_at: row.created_at.toISOString(),
      accepted_at: row.accepted_at?.toISOString() ?? null,
      ready_at: row.ready_at?.toISOString() ?? null,
      picked_up_at: row.picked_up_at?.toISOString() ?? null,
      delivered_at: row.delivered_at?.toISOString() ?? null,
      cancelled_at: row.cancelled_at?.toISOString() ?? null
    }
  };
}

export async function getRiderLocationTool(orderId: string) {
  const pool = getPool();
  const res = await pool.query<{
    rider_id: string | null;
    is_online: boolean | null;
    current_lat: number | null;
    current_lng: number | null;
    last_seen_at: Date | null;
  }>(
    `SELECT o.rider_id, r.is_online, r.current_lat, r.current_lng, r.last_seen_at
     FROM orders o
     LEFT JOIN riders r ON r.id = o.rider_id
     WHERE o.id = $1`,
    [orderId]
  );
  const row = res.rows[0];
  if (!row || !row.rider_id) {
    return { available: false, reason: 'No rider is currently assigned to this order.' };
  }
  if (row.current_lat === null || row.current_lng === null) {
    return {
      available: false,
      rider_id: row.rider_id,
      is_online: row.is_online ?? false,
      reason: 'Rider location coordinates are not yet available.'
    };
  }
  return {
    available: true,
    rider_id: row.rider_id,
    is_online: row.is_online ?? false,
    lat: row.current_lat,
    lng: row.current_lng,
    last_seen_at: row.last_seen_at?.toISOString() ?? null
  };
}

export async function getOrderEtaTool(orderId: string) {
  const pool = getPool();
  const res = await pool.query<{
    status: string;
    accepted_at: Date | null;
    ready_at: Date | null;
    dropoff_lat: number;
    dropoff_lng: number;
    rest_lat: number;
    rest_lng: number;
    avg_prep_seconds: number;
    current_lat: number | null;
    current_lng: number | null;
    last_seen_at: Date | null;
  }>(
    `SELECT o.status, o.accepted_at, o.ready_at, o.dropoff_lat, o.dropoff_lng,
            rest.lat AS rest_lat, rest.lng AS rest_lng, rest.avg_prep_seconds,
            r.current_lat, r.current_lng, r.last_seen_at
     FROM orders o
     JOIN restaurants rest ON rest.id = o.restaurant_id
     LEFT JOIN riders r ON r.id = o.rider_id
     WHERE o.id = $1`,
    [orderId]
  );
  const row = res.rows[0];
  if (!row) return null;

  return calculateOrderEta({
    orderStatus: row.status,
    acceptedAt: row.accepted_at,
    readyAt: row.ready_at,
    restaurantCoords: { lat: row.rest_lat, lng: row.rest_lng },
    dropoffCoords: { lat: row.dropoff_lat, lng: row.dropoff_lng },
    avgPrepSeconds: row.avg_prep_seconds,
    riderCoords:
      row.current_lat !== null && row.current_lng !== null
        ? { lat: row.current_lat, lng: row.current_lng }
        : null,
    riderLastSeenAt: row.last_seen_at
  });
}

export async function getOrderTimelineTool(orderId: string) {
  const pool = getPool();
  const res = await pool.query<{
    event_type: string;
    payload: Record<string, unknown>;
    created_at: Date;
  }>(
    `SELECT event_type, payload, created_at
     FROM tracking_events
     WHERE order_id = $1
     ORDER BY id ASC
     LIMIT 30`,
    [orderId]
  );
  return res.rows.map((r) => ({
    event_type: r.event_type,
    payload: r.payload,
    timestamp: r.created_at.toISOString()
  }));
}

export async function getRestaurantPreparationStatusTool(orderId: string) {
  const pool = getPool();
  const res = await pool.query<{
    status: string;
    accepted_at: Date | null;
    ready_at: Date | null;
    restaurant_name: string;
    avg_prep_seconds: number;
  }>(
    `SELECT o.status, o.accepted_at, o.ready_at, r.name AS restaurant_name, r.avg_prep_seconds
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.id = $1`,
    [orderId]
  );
  const row = res.rows[0];
  if (!row) return null;

  const elapsedSeconds = row.accepted_at
    ? Math.max(
        0,
        Math.floor(((row.ready_at ?? new Date()).getTime() - row.accepted_at.getTime()) / 1000)
      )
    : 0;

  return {
    restaurant_name: row.restaurant_name,
    order_status: row.status,
    avg_prep_seconds: row.avg_prep_seconds,
    elapsed_prep_seconds: elapsedSeconds,
    is_ready: ['READY', 'PICKED_UP', 'DELIVERED'].includes(row.status)
  };
}

export const SUPPORT_TOOL_EXECUTORS = {
  get_order_status: getOrderStatusTool,
  get_rider_location: getRiderLocationTool,
  get_order_eta: getOrderEtaTool,
  get_order_timeline: getOrderTimelineTool,
  get_restaurant_preparation_status: getRestaurantPreparationStatusTool,
  classify_delay: classifyOrderDelay
} as const;

export type SupportToolName = keyof typeof SUPPORT_TOOL_EXECUTORS;
