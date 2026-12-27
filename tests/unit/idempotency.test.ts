import { describe, expect, it } from 'vitest';
import {
  computeOrderRequestHash,
  computeOrderTotal
} from '../../src/modules/orders/service';

describe('Order Idempotency Hashing & Total Calculation', () => {
  it('produces identical hash for identical payload and different hash when changed', () => {
    const base = {
      restaurant_id: '00000000-0000-0000-0000-000000000010',
      items: [{ name: 'Masala Dosa', quantity: 2, unit_price: 120 }],
      dropoff: { lat: 26.85, lng: 80.95 }
    };
    const h1 = computeOrderRequestHash('cust-1', base);
    const h2 = computeOrderRequestHash('cust-1', { ...base });
    const h3 = computeOrderRequestHash('cust-1', {
      ...base,
      items: [{ name: 'Masala Dosa', quantity: 3, unit_price: 120 }]
    });
    const hOtherCustomer = computeOrderRequestHash('cust-2', base);

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toBe(hOtherCustomer);
  });

  it('computes deterministic order total from items or explicit total', () => {
    expect(
      computeOrderTotal({
        restaurant_id: 'r1',
        items: [
          { name: 'Item A', quantity: 2, unit_price: 49.5 },
          { name: 'Item B', quantity: 1, unit_price: 101 }
        ],
        dropoff: { lat: 26.85, lng: 80.95 }
      })
    ).toBe(200);

    expect(
      computeOrderTotal({
        restaurant_id: 'r1',
        total: 155.25,
        dropoff: { lat: 26.85, lng: 80.95 }
      })
    ).toBe(155.25);
  });
});
