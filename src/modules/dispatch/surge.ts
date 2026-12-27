import { getPool } from '../../db/pool';

export async function calculateZoneSurgeMultiplier(
  enabled: boolean
): Promise<{ multiplier: number; pendingOrders: number; availableRiders: number }> {
  if (!enabled) {
    return { multiplier: 1.0, pendingOrders: 0, availableRiders: 1 };
  }

  const pool = getPool();
  const [ordersRes, ridersRes] = await Promise.all([
    pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM orders WHERE status IN ('ACCEPTED', 'READY')`
    ),
    pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM riders
       WHERE is_online = TRUE AND active_deliveries < capacity`
    )
  ]);

  const pendingOrders = Number(ordersRes.rows[0]?.cnt ?? 0);
  const availableRiders = Math.max(1, Number(ridersRes.rows[0]?.cnt ?? 0));
  const ratio = pendingOrders / availableRiders;

  let multiplier = 1.0;
  if (ratio >= 3.0) multiplier = 1.5;
  else if (ratio >= 2.0) multiplier = 1.3;
  else if (ratio >= 1.2) multiplier = 1.15;

  return {
    multiplier: Number(multiplier.toFixed(2)),
    pendingOrders,
    availableRiders
  };
}
