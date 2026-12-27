import { describe, expect, it } from 'vitest';
import { calculateOrderEta } from '../../src/modules/tracking/eta';

describe('ETA Calculation Service', () => {
  const restaurantCoords = { lat: 26.8467, lng: 80.9462 };
  const dropoffCoords = { lat: 26.8667, lng: 80.9662 };

  it('returns positive estimated ETA during ACCEPTED / READY / PICKED_UP', () => {
    const now = new Date('2026-01-01T12:00:00Z');
    const acceptedEta = calculateOrderEta({
      orderStatus: 'ACCEPTED',
      acceptedAt: new Date('2026-01-01T11:55:00Z'),
      readyAt: null,
      restaurantCoords,
      dropoffCoords,
      avgPrepSeconds: 600,
      riderCoords: null,
      riderLastSeenAt: null,
      now
    });
    expect(acceptedEta.eta_status).toBe('ESTIMATED');
    expect(acceptedEta.eta_seconds).toBeGreaterThan(300);

    const pickedUpEta = calculateOrderEta({
      orderStatus: 'PICKED_UP',
      acceptedAt: new Date('2026-01-01T11:50:00Z'),
      readyAt: new Date('2026-01-01T11:58:00Z'),
      restaurantCoords,
      dropoffCoords,
      avgPrepSeconds: 600,
      riderCoords: { lat: 26.8567, lng: 80.9562 },
      riderLastSeenAt: new Date('2026-01-01T11:59:50Z'),
      now
    });
    expect(pickedUpEta.eta_status).toBe('ESTIMATED');
    expect(pickedUpEta.eta_seconds).toBeGreaterThan(0);
    expect(pickedUpEta.eta_seconds).toBeLessThan(acceptedEta.eta_seconds!);
  });

  it('marks ETA UNAVAILABLE when rider GPS is missing or stale during PICKED_UP', () => {
    const now = new Date('2026-01-01T12:00:00Z');
    const staleEta = calculateOrderEta({
      orderStatus: 'PICKED_UP',
      acceptedAt: new Date('2026-01-01T11:45:00Z'),
      readyAt: new Date('2026-01-01T11:52:00Z'),
      restaurantCoords,
      dropoffCoords,
      avgPrepSeconds: 600,
      riderCoords: { lat: 26.85, lng: 80.95 },
      riderLastSeenAt: new Date('2026-01-01T11:58:00Z'), // 120s stale
      now
    });
    expect(staleEta.eta_status).toBe('UNAVAILABLE');
    expect(staleEta.eta_seconds).toBeNull();
  });

  it('returns 0 ETA for DELIVERED and null for CANCELLED', () => {
    const delivered = calculateOrderEta({
      orderStatus: 'DELIVERED',
      acceptedAt: null,
      readyAt: null,
      restaurantCoords,
      dropoffCoords,
      avgPrepSeconds: 600,
      riderCoords: null,
      riderLastSeenAt: null
    });
    expect(delivered.eta_status).toBe('DELIVERED');
    expect(delivered.eta_seconds).toBe(0);

    const cancelled = calculateOrderEta({
      orderStatus: 'CANCELLED',
      acceptedAt: null,
      readyAt: null,
      restaurantCoords,
      dropoffCoords,
      avgPrepSeconds: 600,
      riderCoords: null,
      riderLastSeenAt: null
    });
    expect(cancelled.eta_status).toBe('CANCELLED');
    expect(cancelled.eta_seconds).toBeNull();
  });
});
