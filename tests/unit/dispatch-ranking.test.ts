import { describe, expect, it } from 'vitest';
import { haversineDistanceMeters } from '../../src/common/geo';
import { evaluateBatchCompatibility } from '../../src/modules/dispatch/batching';

describe('Geo & Route Batching Ranking', () => {
  it('computes realistic Haversine distances', () => {
    const d = haversineDistanceMeters(
      { lat: 26.8467, lng: 80.9462 },
      { lat: 26.8567, lng: 80.9462 }
    );
    expect(d).toBeGreaterThan(1000);
    expect(d).toBeLessThan(1200);
  });

  it('approves route batching for nearby pickups and dropoffs, rejects far detours', () => {
    const active = {
      restaurantCoords: { lat: 26.8467, lng: 80.9462 },
      dropoffCoords: { lat: 26.86, lng: 80.95 }
    };
    const nearby = {
      restaurantCoords: { lat: 26.8475, lng: 80.947 },
      dropoffCoords: { lat: 26.862, lng: 80.951 }
    };
    const farAway = {
      restaurantCoords: { lat: 26.92, lng: 81.02 },
      dropoffCoords: { lat: 26.95, lng: 81.05 }
    };

    expect(evaluateBatchCompatibility(active, nearby).compatible).toBe(true);
    expect(evaluateBatchCompatibility(active, farAway).compatible).toBe(false);
  });
});
