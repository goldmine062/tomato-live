import { Coordinates, haversineDistanceMeters } from '../../common/geo';
import { AppError } from '../../common/errors';
import { getConfig } from '../../config/env';
import { getPool, withTransaction } from '../../db/pool';
import { getRedis } from '../../db/redis';
import { AuthActor } from '../auth/jwt';
import { calculateOrderEta } from '../tracking/eta';
import { publishTrackingEvent } from '../tracking/pubsub';

export const REDIS_RIDERS_GEO_KEY = 'riders:geo';
export const REDIS_RIDERS_LAST_SEEN_KEY = 'riders:last_seen';
export const redisRiderLocKey = (riderId: string) => `rider:loc:${riderId}`;

export interface LocationPingInput {
  lat: number;
  lng: number;
  timestamp?: string | number;
  seq?: number;
}

export interface CandidateRider {
  riderId: string;
  distanceMeters: number;
  lat: number;
  lng: number;
}

function parsePingTimestamp(ts?: string | number): Date {
  if (ts === undefined) return new Date();
  if (typeof ts === 'number') {
    const ms = ts < 1e12 ? ts * 1000 : ts;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) {
      throw new AppError(400, 'INVALID_TIMESTAMP', 'Invalid numeric location timestamp');
    }
    return d;
  }
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) {
    throw new AppError(400, 'INVALID_TIMESTAMP', 'Invalid ISO location timestamp');
  }
  return d;
}

export async function ingestRiderLocation(
  actor: AuthActor,
  riderId: string,
  input: LocationPingInput
): Promise<{ rider_id: string; is_online: boolean; last_seen_at: string; lat: number; lng: number }> {
  if (actor.role !== 'admin' && (actor.role !== 'rider' || actor.actor_id !== riderId)) {
    throw new AppError(403, 'FORBIDDEN', 'Riders can only update their own location');
  }

  const pingTime = parsePingTimestamp(input.timestamp);
  const now = new Date();
  if (pingTime.getTime() - now.getTime() > 60_000) {
    throw new AppError(400, 'INVALID_TIMESTAMP', 'Location timestamp cannot be far in the future');
  }

  const pool = getPool();
  const riderRes = await pool.query<{
    id: string;
    last_ping_at: Date | null;
    last_ping_seq: string;
  }>('SELECT id, last_ping_at, last_ping_seq FROM riders WHERE id = $1', [riderId]);

  const rider = riderRes.rows[0];
  if (!rider) {
    throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found');
  }

  if (rider.last_ping_at && pingTime.getTime() < rider.last_ping_at.getTime()) {
    throw new AppError(
      409,
      'STALE_LOCATION_UPDATE',
      'Location update timestamp is older than the latest recorded ping'
    );
  }

  const currentSeq = Number(rider.last_ping_seq);
  if (input.seq !== undefined && input.seq <= currentSeq) {
    throw new AppError(
      409,
      'STALE_LOCATION_UPDATE',
      'Location sequence number is older than or equal to the latest recorded ping'
    );
  }

  const nextSeq = input.seq ?? currentSeq + 1;

  // Update PostgreSQL latest location with monotonic timestamp guard
  const updateRes = await pool.query<{ last_seen_at: Date }>(
    `UPDATE riders
     SET current_lat = $1,
         current_lng = $2,
         is_online = TRUE,
         last_seen_at = NOW(),
         last_ping_at = $3,
         last_ping_seq = $4
     WHERE id = $5
       AND (last_ping_at IS NULL OR last_ping_at <= $3)
     RETURNING last_seen_at`,
    [input.lat, input.lng, pingTime, nextSeq, riderId]
  );

  if (updateRes.rows.length === 0) {
    throw new AppError(409, 'STALE_LOCATION_UPDATE', 'Concurrent newer location update already applied');
  }

  const seenAt = updateRes.rows[0]!.last_seen_at;

  // Update Redis GEO + Hash + ZSET (best-effort if Redis temporarily unavailable)
  try {
    const redis = getRedis();
    const seenMs = seenAt.getTime();
    await redis
      .pipeline()
      .geoadd(REDIS_RIDERS_GEO_KEY, input.lng, input.lat, riderId)
      .hset(redisRiderLocKey(riderId), {
        lat: String(input.lat),
        lng: String(input.lng),
        ts: String(seenMs)
      })
      .expire(redisRiderLocKey(riderId), getConfig().RIDER_OFFLINE_THRESHOLD_SECONDS * 2)
      .zadd(REDIS_RIDERS_LAST_SEEN_KEY, seenMs, riderId)
      .exec();
  } catch (err) {
    console.warn('[locations] Redis GEO update failed, PostgreSQL state preserved:', (err as Error).message);
  }

  // Sample historical rider_locations at most once every 30 seconds to avoid unbounded table growth
  await pool.query(
    `INSERT INTO rider_locations (rider_id, order_id, lat, lng, recorded_at)
     SELECT $1,
            (SELECT id FROM orders WHERE rider_id = $1 AND status IN ('READY', 'PICKED_UP') ORDER BY updated_at DESC LIMIT 1),
            $2, $3, $4
     WHERE NOT EXISTS (
       SELECT 1 FROM rider_locations
       WHERE rider_id = $1 AND recorded_at > NOW() - INTERVAL '30 seconds'
     )`,
    [riderId, input.lat, input.lng, seenAt]
  );

  // Fan out live tracking & ETA updates for active orders assigned to this rider
  const activeOrdersRes = await pool.query<{
    id: string;
    status: string;
    accepted_at: Date | null;
    ready_at: Date | null;
    dropoff_lat: number;
    dropoff_lng: number;
    rest_lat: number;
    rest_lng: number;
    avg_prep_seconds: number;
  }>(
    `SELECT o.id, o.status, o.accepted_at, o.ready_at, o.dropoff_lat, o.dropoff_lng,
            r.lat AS rest_lat, r.lng AS rest_lng, r.avg_prep_seconds
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.rider_id = $1 AND o.status IN ('READY', 'PICKED_UP')`,
    [riderId]
  );

  for (const ord of activeOrdersRes.rows) {
    const eta = calculateOrderEta({
      orderStatus: ord.status,
      acceptedAt: ord.accepted_at,
      readyAt: ord.ready_at,
      restaurantCoords: { lat: ord.rest_lat, lng: ord.rest_lng },
      dropoffCoords: { lat: ord.dropoff_lat, lng: ord.dropoff_lng },
      avgPrepSeconds: ord.avg_prep_seconds,
      riderCoords: { lat: input.lat, lng: input.lng },
      riderLastSeenAt: seenAt
    });

    await pool.query(`UPDATE orders SET current_eta_at = $1 WHERE id = $2`, [
      eta.eta_at ? new Date(eta.eta_at) : null,
      ord.id
    ]);

    await publishTrackingEvent(ord.id, 'rider.location_updated', {
      rider_id: riderId,
      lat: input.lat,
      lng: input.lng,
      eta_at: eta.eta_at,
      eta_seconds: eta.eta_seconds,
      eta_status: eta.eta_status
    });
  }

  return {
    rider_id: riderId,
    is_online: true,
    last_seen_at: seenAt.toISOString(),
    lat: input.lat,
    lng: input.lng
  };
}

export async function findNearestOnlineRiders(
  center: Coordinates,
  radiusMeters: number,
  excludedRiderIds: string[] = []
): Promise<CandidateRider[]> {
  const config = getConfig();
  const excludedSet = new Set(excludedRiderIds);
  const cutoffMs = Date.now() - config.RIDER_OFFLINE_THRESHOLD_SECONDS * 1000;

  try {
    const redis = getRedis();
    const raw = (await redis.call(
      'GEOSEARCH',
      REDIS_RIDERS_GEO_KEY,
      'FROMLONLAT',
      String(center.lng),
      String(center.lat),
      'BYRADIUS',
      String(radiusMeters),
      'm',
      'ASC',
      'WITHDIST',
      'WITHCOORD',
      'COUNT',
      '200'
    )) as Array<[string, string, [string, string]]>;

    if (Array.isArray(raw) && raw.length > 0) {
      const pipeline = redis.pipeline();
      const parsed = raw.map((entry) => ({
        riderId: entry[0],
        distanceMeters: Number(entry[1]),
        lng: Number(entry[2][0]),
        lat: Number(entry[2][1])
      }));

      for (const item of parsed) {
        pipeline.zscore(REDIS_RIDERS_LAST_SEEN_KEY, item.riderId);
      }
      const scores = await pipeline.exec();

      const fresh: CandidateRider[] = [];
      for (let i = 0; i < parsed.length; i++) {
        const candidate = parsed[i]!;
        if (excludedSet.has(candidate.riderId)) continue;
        const scoreVal = scores?.[i]?.[1];
        const lastSeenMs = scoreVal !== null && scoreVal !== undefined ? Number(scoreVal) : 0;
        if (lastSeenMs >= cutoffMs) {
          fresh.push(candidate);
        }
      }
      if (fresh.length > 0) return fresh;
    }
  } catch (err) {
    console.warn('[locations] Redis GEOSEARCH fallback to PostgreSQL:', (err as Error).message);
  }

  // PostgreSQL fallback when Redis is unavailable or empty after restart
  const pool = getPool();
  const rows = await pool.query<{
    id: string;
    current_lat: number;
    current_lng: number;
  }>(
    `SELECT id, current_lat, current_lng
     FROM riders
     WHERE is_online = TRUE
       AND current_lat IS NOT NULL
       AND current_lng IS NOT NULL
       AND last_seen_at >= NOW() - make_interval(secs => $1)
       AND active_deliveries < capacity`,
    [config.RIDER_OFFLINE_THRESHOLD_SECONDS]
  );

  const candidates: CandidateRider[] = [];
  for (const r of rows.rows) {
    if (excludedSet.has(r.id)) continue;
    const dist = haversineDistanceMeters(center, { lat: r.current_lat, lng: r.current_lng });
    if (dist <= radiusMeters) {
      candidates.push({
        riderId: r.id,
        distanceMeters: dist,
        lat: r.current_lat,
        lng: r.current_lng
      });
    }
  }

  candidates.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return candidates;
}

export async function reapOfflineRiders(): Promise<number> {
  const config = getConfig();
  const expiredRiderIds = await withTransaction(async (client) => {
    const res = await client.query<{ id: string }>(
      `UPDATE riders
       SET is_online = FALSE
       WHERE is_online = TRUE
         AND (last_seen_at IS NULL OR last_seen_at < NOW() - make_interval(secs => $1))
       RETURNING id`,
      [config.RIDER_OFFLINE_THRESHOLD_SECONDS]
    );
    return res.rows.map((r) => r.id);
  });

  if (expiredRiderIds.length === 0) return 0;

  try {
    const redis = getRedis();
    const pipeline = redis.pipeline();
    for (const id of expiredRiderIds) {
      pipeline.zrem(REDIS_RIDERS_GEO_KEY, id);
      pipeline.zrem(REDIS_RIDERS_LAST_SEEN_KEY, id);
    }
    await pipeline.exec();
  } catch (err) {
    console.warn('[offline-reaper] Redis cleanup failed:', (err as Error).message);
  }

  const pool = getPool();
  const activeOrders = await pool.query<{ id: string; rider_id: string }>(
    `SELECT id, rider_id
     FROM orders
     WHERE rider_id = ANY($1::uuid[]) AND status IN ('READY', 'PICKED_UP')`,
    [expiredRiderIds]
  );

  for (const ord of activeOrders.rows) {
    const trackRes = await pool.query<{ id: string }>(
      `INSERT INTO tracking_events (order_id, event_type, payload)
       VALUES ($1, 'rider.offline', $2)
       RETURNING id`,
      [ord.id, JSON.stringify({ rider_id: ord.rider_id, reason: 'No location ping within 60s' })]
    );
    await publishTrackingEvent(
      ord.id,
      'rider.offline',
      { rider_id: ord.rider_id, reason: 'No location ping within 60s' },
      trackRes.rows[0]!.id
    );
  }

  return expiredRiderIds.length;
}
