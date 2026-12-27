import { PoolClient } from 'pg';
import { AppError } from '../../common/errors';
import { getConfig } from '../../config/env';
import { getPool, withTransaction } from '../../db/pool';
import { AuthActor } from '../auth/jwt';
import { findNearestOnlineRiders } from '../locations/service';
import { calculateOrderEta } from '../tracking/eta';
import { publishTrackingEvent } from '../tracking/pubsub';
import { evaluateBatchCompatibility } from './batching';
import { calculateZoneSurgeMultiplier } from './surge';

export interface DispatchJobPayload {
  order_id: string;
  attempt_no: number;
  excluded_rider_ids: string[];
}

export interface OfferScheduleResult {
  action: 'OFFER_CREATED' | 'RETRY_LATER' | 'DONE';
  offerId?: string;
  riderId?: string;
  expiresAt?: string;
  nextAttemptNo?: number;
  excludedRiderIds?: string[];
  retryDelayMs?: number;
}

export async function dispatchOrderAttempt(job: DispatchJobPayload): Promise<OfferScheduleResult> {
  const config = getConfig();
  const pool = getPool();

  // Read order + restaurant location before candidate query
  const preCheck = await pool.query<{
    id: string;
    status: string;
    rider_id: string | null;
    rest_lat: number;
    rest_lng: number;
    dropoff_lat: number;
    dropoff_lng: number;
  }>(
    `SELECT o.id, o.status, o.rider_id, r.lat AS rest_lat, r.lng AS rest_lng,
            o.dropoff_lat, o.dropoff_lng
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.id = $1`,
    [job.order_id]
  );

  const ord = preCheck.rows[0];
  if (!ord || ord.status !== 'READY' || ord.rider_id !== null) {
    return { action: 'DONE' };
  }

  // Expand radius progressively on retry attempts
  const radiusMultiplier = 1 + Math.floor((job.attempt_no - 1) / 2) * 0.5;
  const searchRadiusM = Math.min(
    config.DISPATCH_MAX_RADIUS_METERS,
    Math.round(config.DISPATCH_SEARCH_RADIUS_METERS * radiusMultiplier)
  );

  // Merge job-excluded riders with any riders who already expired/declined this order in DB
  const pastOffers = await pool.query<{ rider_id: string }>(
    `SELECT DISTINCT rider_id FROM rider_offers WHERE order_id = $1`,
    [job.order_id]
  );
  const excludedSet = new Set<string>(job.excluded_rider_ids ?? []);
  for (const row of pastOffers.rows) {
    excludedSet.add(row.rider_id);
  }

  const nearbyCandidates = await findNearestOnlineRiders(
    { lat: ord.rest_lat, lng: ord.rest_lng },
    searchRadiusM,
    Array.from(excludedSet)
  );

  const surgeInfo = await calculateZoneSurgeMultiplier(config.ENABLE_SURGE_SCORING);

  const txResult = await withTransaction(async (client: PoolClient): Promise<OfferScheduleResult> => {
    // 1. Canonical lock order: orders -> riders -> rider_offers
    const lockedOrderRes = await client.query<{
      id: string;
      status: string;
      rider_id: string | null;
      dropoff_lat: number;
      dropoff_lng: number;
    }>('SELECT id, status, rider_id, dropoff_lat, dropoff_lng FROM orders WHERE id = $1 FOR UPDATE', [
      job.order_id
    ]);
    const lockedOrder = lockedOrderRes.rows[0];

    if (!lockedOrder || lockedOrder.status !== 'READY' || lockedOrder.rider_id !== null) {
      await client.query(
        `INSERT INTO dispatch_attempts (order_id, attempt_no, search_radius_m, candidates_found, outcome)
         VALUES ($1, $2, $3, 0, 'ALREADY_ASSIGNED')`,
        [job.order_id, job.attempt_no, searchRadiusM]
      );
      return { action: 'DONE' };
    }

    // Check if an unexpired PENDING offer already exists (guards against duplicate queue jobs)
    const pendingRes = await client.query<{ id: string }>(
      `SELECT id FROM rider_offers WHERE order_id = $1 AND status = 'PENDING' FOR UPDATE`,
      [job.order_id]
    );
    if (pendingRes.rows.length > 0) {
      return { action: 'DONE' };
    }

    if (surgeInfo.multiplier > 1.0) {
      await client.query(`UPDATE orders SET surge_multiplier = $1 WHERE id = $2`, [
        surgeInfo.multiplier.toFixed(2),
        job.order_id
      ]);
    }

    for (const candidate of nearbyCandidates) {
      const riderRes = await client.query<{
        id: string;
        capacity: number;
        active_deliveries: number;
        is_online: boolean;
        last_seen_at: Date | null;
      }>(
        `SELECT id, capacity, active_deliveries, is_online, last_seen_at
         FROM riders
         WHERE id = $1
         FOR UPDATE`,
        [candidate.riderId]
      );
      const rider = riderRes.rows[0];
      if (!rider) continue;

      const isRecentlySeen =
        rider.last_seen_at !== null &&
        Date.now() - rider.last_seen_at.getTime() <= config.RIDER_OFFLINE_THRESHOLD_SECONDS * 1000;

      if (!rider.is_online || !isRecentlySeen || rider.active_deliveries >= rider.capacity) {
        continue;
      }

      // Bonus B1: Check route batching compatibility if rider already carries 1 active order
      if (rider.active_deliveries > 0 && config.ENABLE_BATCHING) {
        const activeRouteRes = await client.query<{
          rest_lat: number;
          rest_lng: number;
          dropoff_lat: number;
          dropoff_lng: number;
        }>(
          `SELECT r.lat AS rest_lat, r.lng AS rest_lng, o.dropoff_lat, o.dropoff_lng
           FROM orders o
           JOIN restaurants r ON r.id = o.restaurant_id
           WHERE o.rider_id = $1 AND o.status IN ('READY', 'PICKED_UP')
           LIMIT 1`,
          [rider.id]
        );
        const activeRoute = activeRouteRes.rows[0];
        if (activeRoute) {
          const compat = evaluateBatchCompatibility(
            {
              restaurantCoords: { lat: activeRoute.rest_lat, lng: activeRoute.rest_lng },
              dropoffCoords: { lat: activeRoute.dropoff_lat, lng: activeRoute.dropoff_lng }
            },
            {
              restaurantCoords: { lat: ord.rest_lat, lng: ord.rest_lng },
              dropoffCoords: { lat: ord.dropoff_lat, lng: ord.dropoff_lng }
            }
          );
          if (!compat.compatible) {
            continue;
          }
        }
      }

      // Create 30-second offer using PostgreSQL clock
      const offerRes = await client.query<{ id: string; expires_at: Date }>(
        `INSERT INTO rider_offers (order_id, rider_id, attempt_no, distance_meters, status, expires_at)
         VALUES ($1, $2, $3, $4, 'PENDING', NOW() + make_interval(secs => $5))
         RETURNING id, expires_at`,
        [
          job.order_id,
          rider.id,
          job.attempt_no,
          candidate.distanceMeters,
          config.DISPATCH_OFFER_TTL_SECONDS
        ]
      );
      const offer = offerRes.rows[0]!;

      await client.query(
        `INSERT INTO dispatch_attempts (order_id, attempt_no, search_radius_m, candidates_found, outcome)
         VALUES ($1, $2, $3, $4, 'OFFER_SENT')`,
        [job.order_id, job.attempt_no, searchRadiusM, nearbyCandidates.length]
      );

      return {
        action: 'OFFER_CREATED',
        offerId: offer.id,
        riderId: rider.id,
        expiresAt: offer.expires_at.toISOString()
      };
    }

    // No eligible rider found in this attempt
    const exhausted = job.attempt_no >= config.DISPATCH_MAX_ATTEMPTS;
    await client.query(
      `INSERT INTO dispatch_attempts (order_id, attempt_no, search_radius_m, candidates_found, outcome)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        job.order_id,
        job.attempt_no,
        searchRadiusM,
        nearbyCandidates.length,
        exhausted ? 'EXHAUSTED' : 'NO_RIDERS'
      ]
    );

    if (exhausted) {
      return { action: 'DONE' };
    }

    return {
      action: 'RETRY_LATER',
      nextAttemptNo: job.attempt_no + 1,
      excludedRiderIds: Array.from(excludedSet),
      retryDelayMs: Math.min(5000, job.attempt_no * 1500)
    };
  });

  return txResult;
}

export async function getRiderPendingOffers(actor: AuthActor, riderId: string) {
  if (actor.role !== 'admin' && (actor.role !== 'rider' || actor.actor_id !== riderId)) {
    throw new AppError(403, 'FORBIDDEN', 'Riders can only view their own offers');
  }

  const pool = getPool();
  const riderCheck = await pool.query('SELECT id FROM riders WHERE id = $1', [riderId]);
  if (riderCheck.rows.length === 0) {
    throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found');
  }

  const res = await pool.query<{
    offer_id: string;
    order_id: string;
    expires_at: Date;
    distance_meters: number;
  }>(
    `SELECT id AS offer_id, order_id, expires_at, distance_meters
     FROM rider_offers
     WHERE rider_id = $1 AND status = 'PENDING' AND expires_at > NOW()
     ORDER BY created_at ASC`,
    [riderId]
  );

  return {
    offers: res.rows.map((r) => ({
      offer_id: r.offer_id,
      order_id: r.order_id,
      expires_at: r.expires_at.toISOString(),
      distance_meters: Math.round(r.distance_meters)
    }))
  };
}

export async function acceptRiderOffer(
  actor: AuthActor,
  riderId: string,
  offerId: string,
  onOutboxInserted?: () => void
) {
  if (actor.role !== 'admin' && (actor.role !== 'rider' || actor.actor_id !== riderId)) {
    throw new AppError(403, 'FORBIDDEN', 'Riders can only accept their own offers');
  }

  const pool = getPool();
  const lookupRes = await pool.query<{ order_id: string; rider_id: string }>(
    'SELECT order_id, rider_id FROM rider_offers WHERE id = $1',
    [offerId]
  );
  const offerMeta = lookupRes.rows[0];
  if (!offerMeta) {
    throw new AppError(404, 'OFFER_NOT_FOUND', 'Offer not found');
  }
  if (offerMeta.rider_id !== riderId) {
    throw new AppError(403, 'FORBIDDEN', 'Offer does not belong to this rider');
  }

  const txResult = await withTransaction(async (client: PoolClient) => {
    // Strict canonical lock order: orders -> riders -> rider_offers
    const orderRes = await client.query<{
      id: string;
      status: string;
      rider_id: string | null;
      restaurant_id: string;
      accepted_at: Date | null;
      ready_at: Date | null;
      dropoff_lat: number;
      dropoff_lng: number;
    }>(
      `SELECT id, status, rider_id, restaurant_id, accepted_at, ready_at, dropoff_lat, dropoff_lng
       FROM orders
       WHERE id = $1
       FOR UPDATE`,
      [offerMeta.order_id]
    );
    const order = orderRes.rows[0];
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    }

    const riderRes = await client.query<{
      id: string;
      capacity: number;
      active_deliveries: number;
      is_online: boolean;
      current_lat: number | null;
      current_lng: number | null;
      last_seen_at: Date | null;
    }>(
      `SELECT id, capacity, active_deliveries, is_online, current_lat, current_lng, last_seen_at
       FROM riders
       WHERE id = $1
       FOR UPDATE`,
      [riderId]
    );
    const rider = riderRes.rows[0];
    if (!rider) {
      throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found');
    }

    const offerRes = await client.query<{
      id: string;
      status: string;
      attempt_no: number;
      is_unexpired: boolean;
    }>(
      `SELECT id, status, attempt_no, (expires_at > NOW()) AS is_unexpired
       FROM rider_offers
       WHERE id = $1
       FOR UPDATE`,
      [offerId]
    );
    const offer = offerRes.rows[0]!;

    // Handle expired offer explicitly (commit EXPIRED transition before throwing 410)
    if (offer.status === 'EXPIRED' || (offer.status === 'PENDING' && !offer.is_unexpired)) {
      let wakeOutbox = false;
      if (offer.status === 'PENDING') {
        await client.query(
          `UPDATE rider_offers SET status = 'EXPIRED', responded_at = NOW() WHERE id = $1`,
          [offerId]
        );
        if (order.status === 'READY' && order.rider_id === null) {
          await client.query(
            `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
             VALUES ('order', $1, 'ORDER_READY', $2)`,
            [
              order.id,
              JSON.stringify({
                order_id: order.id,
                attempt_no: offer.attempt_no + 1,
                excluded_rider_ids: [riderId]
              })
            ]
          );
          wakeOutbox = true;
        }
      }
      return { outcome: 'EXPIRED' as const, wakeOutbox };
    }

    if (offer.status !== 'PENDING') {
      return { outcome: 'NOT_PENDING' as const, status: offer.status };
    }

    if (order.status !== 'READY' || order.rider_id !== null) {
      return { outcome: 'ALREADY_ASSIGNED' as const };
    }

    if (!rider.is_online) {
      return { outcome: 'RIDER_OFFLINE' as const };
    }

    if (rider.active_deliveries >= rider.capacity) {
      return { outcome: 'AT_CAPACITY' as const };
    }

    const restRes = await client.query<{ lat: number; lng: number; avg_prep_seconds: number }>(
      'SELECT lat, lng, avg_prep_seconds FROM restaurants WHERE id = $1',
      [order.restaurant_id]
    );
    const restaurant = restRes.rows[0]!;

    const eta = calculateOrderEta({
      orderStatus: order.status,
      acceptedAt: order.accepted_at,
      readyAt: order.ready_at,
      restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
      dropoffCoords: { lat: order.dropoff_lat, lng: order.dropoff_lng },
      avgPrepSeconds: restaurant.avg_prep_seconds,
      riderCoords:
        rider.current_lat !== null && rider.current_lng !== null
          ? { lat: rider.current_lat, lng: rider.current_lng }
          : null,
      riderLastSeenAt: rider.last_seen_at
    });

    await client.query(
      `UPDATE rider_offers SET status = 'ACCEPTED', responded_at = NOW() WHERE id = $1`,
      [offerId]
    );

    await client.query(
      `UPDATE orders
       SET rider_id = $1, current_eta_at = $2, version = version + 1, updated_at = NOW()
       WHERE id = $3 AND rider_id IS NULL`,
      [riderId, eta.eta_at ? new Date(eta.eta_at) : null, order.id]
    );

    await client.query(
      `INSERT INTO rider_assignments (order_id, rider_id, offer_id, status)
       VALUES ($1, $2, $3, 'ACTIVE')`,
      [order.id, riderId, offerId]
    );

    await client.query(
      `UPDATE riders SET active_deliveries = active_deliveries + 1 WHERE id = $1`,
      [riderId]
    );

    const trackRes = await client.query<{ id: string }>(
      `INSERT INTO tracking_events (order_id, event_type, payload)
       VALUES ($1, 'rider.assigned', $2)
       RETURNING id`,
      [
        order.id,
        JSON.stringify({
          rider_id: riderId,
          offer_id: offerId,
          eta_at: eta.eta_at,
          eta_seconds: eta.eta_seconds
        })
      ]
    );

    return {
      outcome: 'ACCEPTED' as const,
      orderId: order.id,
      trackingEventId: trackRes.rows[0]!.id,
      etaAt: eta.eta_at,
      etaSeconds: eta.eta_seconds
    };
  });

  if (txResult.outcome === 'EXPIRED') {
    if (txResult.wakeOutbox && onOutboxInserted) onOutboxInserted();
    throw new AppError(410, 'OFFER_EXPIRED', 'This dispatch offer has expired');
  }
  if (txResult.outcome === 'NOT_PENDING') {
    throw new AppError(
      409,
      'OFFER_ALREADY_PROCESSED',
      `Offer is no longer pending (status: ${txResult.status})`
    );
  }
  if (txResult.outcome === 'ALREADY_ASSIGNED') {
    throw new AppError(409, 'ORDER_ALREADY_ASSIGNED', 'Order has already been assigned or is no longer READY');
  }
  if (txResult.outcome === 'RIDER_OFFLINE') {
    throw new AppError(409, 'RIDER_OFFLINE', 'Rider must be online to accept an offer');
  }
  if (txResult.outcome === 'AT_CAPACITY') {
    throw new AppError(409, 'RIDER_AT_CAPACITY', 'Rider has reached maximum carrying capacity');
  }

  await publishTrackingEvent(
    txResult.orderId,
    'rider.assigned',
    {
      rider_id: riderId,
      offer_id: offerId,
      eta_at: txResult.etaAt,
      eta_seconds: txResult.etaSeconds
    },
    txResult.trackingEventId
  );

  return {
    offer_id: offerId,
    order_id: txResult.orderId,
    rider_id: riderId,
    status: 'ACCEPTED'
  };
}

export async function expirePendingOffer(offerId: string): Promise<{
  expired: boolean;
  requeue?: DispatchJobPayload;
}> {
  const pool = getPool();
  const meta = await pool.query<{ order_id: string }>('SELECT order_id FROM rider_offers WHERE id = $1', [
    offerId
  ]);
  const row = meta.rows[0];
  if (!row) return { expired: false };

  return withTransaction(async (client: PoolClient) => {
    // Canonical lock order: orders -> rider_offers
    const orderRes = await client.query<{ id: string; status: string; rider_id: string | null }>(
      'SELECT id, status, rider_id FROM orders WHERE id = $1 FOR UPDATE',
      [row.order_id]
    );
    const order = orderRes.rows[0];

    const offerRes = await client.query<{
      id: string;
      rider_id: string;
      attempt_no: number;
      status: string;
      is_expired: boolean;
    }>(
      `SELECT id, rider_id, attempt_no, status, (expires_at <= NOW()) AS is_expired
       FROM rider_offers
       WHERE id = $1
       FOR UPDATE`,
      [offerId]
    );
    const offer = offerRes.rows[0];
    if (!offer || offer.status !== 'PENDING' || !offer.is_expired) {
      return { expired: false };
    }

    await client.query(
      `UPDATE rider_offers SET status = 'EXPIRED', responded_at = NOW() WHERE id = $1`,
      [offerId]
    );

    if (order && order.status === 'READY' && order.rider_id === null) {
      return {
        expired: true,
        requeue: {
          order_id: order.id,
          attempt_no: offer.attempt_no + 1,
          excluded_rider_ids: [offer.rider_id]
        }
      };
    }

    return { expired: true };
  });
}

export async function sweepExpiredOffers(): Promise<DispatchJobPayload[]> {
  const pool = getPool();
  const stale = await pool.query<{ id: string }>(
    `SELECT id FROM rider_offers WHERE status = 'PENDING' AND expires_at <= NOW() LIMIT 50`
  );

  const requeues: DispatchJobPayload[] = [];
  for (const row of stale.rows) {
    const res = await expirePendingOffer(row.id);
    if (res.expired && res.requeue) {
      requeues.push(res.requeue);
    }
  }
  return requeues;
}
