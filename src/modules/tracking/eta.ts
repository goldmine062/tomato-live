import { Coordinates, haversineDistanceMeters } from '../../common/geo';
import { getConfig } from '../../config/env';

export type EtaStatus = 'ESTIMATED' | 'DELIVERED' | 'CANCELLED' | 'UNAVAILABLE';

export interface EtaInput {
  orderStatus: string;
  acceptedAt: Date | null;
  readyAt: Date | null;
  restaurantCoords: Coordinates;
  dropoffCoords: Coordinates;
  avgPrepSeconds: number;
  riderCoords: Coordinates | null;
  riderLastSeenAt: Date | null;
  now?: Date;
}

export interface EtaResult {
  eta_status: EtaStatus;
  eta_seconds: number | null;
  eta_at: string | null;
  breakdown: {
    prep_remaining_seconds: number;
    pickup_travel_seconds: number | null;
    dropoff_travel_seconds: number | null;
    road_factor: number;
    assumed_speed_kmh: number;
  };
  disclaimer: string;
}

const ROAD_TORTUOSITY_FACTOR = 1.35;
const UNASSIGNED_DISPATCH_BUFFER_SECONDS = 180;

export function calculateOrderEta(input: EtaInput): EtaResult {
  const config = getConfig();
  const now = input.now ?? new Date();
  const speedMetersPerSec = (config.AVG_RIDER_SPEED_KMH * 1000) / 3600;
  const offlineThresholdMs = config.RIDER_OFFLINE_THRESHOLD_SECONDS * 1000;

  const baseBreakdown = {
    prep_remaining_seconds: 0,
    pickup_travel_seconds: null as number | null,
    dropoff_travel_seconds: null as number | null,
    road_factor: ROAD_TORTUOSITY_FACTOR,
    assumed_speed_kmh: config.AVG_RIDER_SPEED_KMH
  };

  if (input.orderStatus === 'DELIVERED') {
    return {
      eta_status: 'DELIVERED',
      eta_seconds: 0,
      eta_at: now.toISOString(),
      breakdown: baseBreakdown,
      disclaimer: 'Order has been delivered.'
    };
  }

  if (input.orderStatus === 'CANCELLED') {
    return {
      eta_status: 'CANCELLED',
      eta_seconds: null,
      eta_at: null,
      breakdown: baseBreakdown,
      disclaimer: 'Order has been cancelled.'
    };
  }

  const riderHasFreshGps =
    input.riderCoords !== null &&
    input.riderLastSeenAt !== null &&
    now.getTime() - input.riderLastSeenAt.getTime() <= offlineThresholdMs;

  const travelSeconds = (from: Coordinates, to: Coordinates): number => {
    const dist = haversineDistanceMeters(from, to) * ROAD_TORTUOSITY_FACTOR;
    return Math.max(30, Math.round(dist / speedMetersPerSec));
  };

  const restToDropoff = travelSeconds(input.restaurantCoords, input.dropoffCoords);

  if (input.orderStatus === 'PICKED_UP') {
    if (!riderHasFreshGps || !input.riderCoords) {
      return {
        eta_status: 'UNAVAILABLE',
        eta_seconds: null,
        eta_at: null,
        breakdown: {
          ...baseBreakdown,
          dropoff_travel_seconds: restToDropoff
        },
        disclaimer: 'Estimated arrival unavailable: rider GPS is stale or missing.'
      };
    }

    const riderToDropoff = travelSeconds(input.riderCoords, input.dropoffCoords);
    return {
      eta_status: 'ESTIMATED',
      eta_seconds: riderToDropoff,
      eta_at: new Date(now.getTime() + riderToDropoff * 1000).toISOString(),
      breakdown: {
        ...baseBreakdown,
        dropoff_travel_seconds: riderToDropoff
      },
      disclaimer: 'Estimated arrival time only; subject to traffic and route conditions.'
    };
  }

  // PLACED, ACCEPTED, READY
  let prepRemaining = input.avgPrepSeconds;
  if (input.orderStatus === 'READY') {
    prepRemaining = 0;
  } else if (input.acceptedAt) {
    const elapsedSec = Math.max(0, Math.floor((now.getTime() - input.acceptedAt.getTime()) / 1000));
    prepRemaining = Math.max(0, input.avgPrepSeconds - elapsedSec);
  }

  let pickupSeconds: number;
  if (riderHasFreshGps && input.riderCoords) {
    pickupSeconds = travelSeconds(input.riderCoords, input.restaurantCoords);
  } else if (input.orderStatus === 'READY' && input.riderCoords === null) {
    pickupSeconds = UNASSIGNED_DISPATCH_BUFFER_SECONDS;
  } else {
    pickupSeconds = UNASSIGNED_DISPATCH_BUFFER_SECONDS;
  }

  const totalSeconds = Math.max(prepRemaining, pickupSeconds) + restToDropoff;

  return {
    eta_status: 'ESTIMATED',
    eta_seconds: totalSeconds,
    eta_at: new Date(now.getTime() + totalSeconds * 1000).toISOString(),
    breakdown: {
      ...baseBreakdown,
      prep_remaining_seconds: prepRemaining,
      pickup_travel_seconds: pickupSeconds,
      dropoff_travel_seconds: restToDropoff
    },
    disclaimer: 'Estimated arrival time only; subject to kitchen prep and traffic.'
  };
}
