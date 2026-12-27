import { Coordinates, haversineDistanceMeters } from '../../common/geo';

export interface ActiveDeliveryRoute {
  restaurantCoords: Coordinates;
  dropoffCoords: Coordinates;
}

const MAX_PICKUP_SEPARATION_METERS = 2500;
const MAX_DROPOFF_DETOUR_METERS = 3000;

export function evaluateBatchCompatibility(
  activeOrder: ActiveDeliveryRoute,
  newOrder: ActiveDeliveryRoute
): { compatible: boolean; detourMeters: number } {
  const pickupSeparation = haversineDistanceMeters(
    activeOrder.restaurantCoords,
    newOrder.restaurantCoords
  );
  if (pickupSeparation > MAX_PICKUP_SEPARATION_METERS) {
    return { compatible: false, detourMeters: Infinity };
  }

  const dropoffSeparation = haversineDistanceMeters(
    activeOrder.dropoffCoords,
    newOrder.dropoffCoords
  );
  const directActive = haversineDistanceMeters(
    activeOrder.restaurantCoords,
    activeOrder.dropoffCoords
  );
  const batchedPath =
    pickupSeparation +
    haversineDistanceMeters(newOrder.restaurantCoords, activeOrder.dropoffCoords) +
    dropoffSeparation;
  const detourMeters = Math.max(0, batchedPath - directActive);

  return {
    compatible: detourMeters <= MAX_DROPOFF_DETOUR_METERS,
    detourMeters
  };
}
