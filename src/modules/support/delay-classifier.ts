import { getPool } from '../../db/pool';

export type DelayCategory =
  | 'RESTAURANT_PREP_DELAY'
  | 'RIDER_ASSIGNMENT_DELAY'
  | 'RIDER_TRAVEL_DELAY'
  | 'CUSTOMER_DELAY'
  | 'PAYMENT_DELAY'
  | 'SYSTEM_DELAY'
  | 'ON_TIME'
  | 'UNKNOWN';

export interface DelayClassification {
  category: DelayCategory;
  confidence: number;
  evidence: string[];
}

export async function classifyOrderDelay(orderId: string): Promise<DelayClassification> {
  const pool = getPool();

  const orderRes = await pool.query<{
    id: string;
    status: string;
    payment_status: string;
    rider_id: string | null;
    promised_eta_at: Date | null;
    current_eta_at: Date | null;
    accepted_at: Date | null;
    ready_at: Date | null;
    picked_up_at: Date | null;
    delivered_at: Date | null;
    created_at: Date;
    avg_prep_seconds: number;
  }>(
    `SELECT o.id, o.status, o.payment_status, o.rider_id,
            o.promised_eta_at, o.current_eta_at, o.accepted_at, o.ready_at,
            o.picked_up_at, o.delivered_at, o.created_at, r.avg_prep_seconds
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.id = $1`,
    [orderId]
  );

  const ord = orderRes.rows[0];
  if (!ord) {
    return {
      category: 'UNKNOWN',
      confidence: 0,
      evidence: ['Order record not found.']
    };
  }

  const now = new Date();
  const evidence: string[] = [];
  let category: DelayCategory = 'ON_TIME';
  let confidence = 0.85;

  const [dispatchRes, offersRes, outboxRes, riderRes] = await Promise.all([
    pool.query<{ outcome: string; candidates_found: number }>(
      `SELECT outcome, candidates_found FROM dispatch_attempts WHERE order_id = $1 ORDER BY attempt_no DESC LIMIT 5`,
      [orderId]
    ),
    pool.query<{ status: string }>(
      `SELECT status FROM rider_offers WHERE order_id = $1`,
      [orderId]
    ),
    pool.query<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'ORDER_READY'`,
      [orderId]
    ),
    ord.rider_id
      ? pool.query<{ is_online: boolean; last_seen_at: Date | null }>(
          `SELECT is_online, last_seen_at FROM riders WHERE id = $1`,
          [ord.rider_id]
        )
      : Promise.resolve({ rows: [] as Array<{ is_online: boolean; last_seen_at: Date | null }> })
  ]);

  const outboxRows = outboxRes.rows;
  const dispatchRows = dispatchRes.rows;
  const offerRows = offersRes.rows;
  const rider = riderRes.rows[0];

  if (ord.status === 'CANCELLED') {
    category = 'CUSTOMER_DELAY';
    confidence = 0.7;
    evidence.push('Order is currently CANCELLED.');
  } else if (ord.status === 'PLACED' && ord.payment_status !== 'SUCCEEDED') {
    const waitSec = Math.floor((now.getTime() - ord.created_at.getTime()) / 1000);
    if (waitSec > 60) {
      category = 'PAYMENT_DELAY';
      confidence = 0.95;
      evidence.push(`Order has remained PLACED for ${waitSec}s with payment_status=${ord.payment_status}.`);
    } else {
      evidence.push(`Order placed ${waitSec}s ago; awaiting payment confirmation.`);
    }
  } else if (
    ord.status === 'READY' &&
    outboxRows.some((o) => o.status === 'FAILED' || o.attempts >= 3)
  ) {
    category = 'SYSTEM_DELAY';
    confidence = 0.92;
    evidence.push('Outbox dispatch event experienced publish retries or failure.');
  } else if (ord.status === 'READY' && !ord.rider_id) {
    const readyAgeSec = ord.ready_at ? Math.floor((now.getTime() - ord.ready_at.getTime()) / 1000) : 0;
    const expiredCount = offerRows.filter((o) => o.status === 'EXPIRED').length;
    const noRiderAttempts = dispatchRows.filter(
      (d) => d.outcome === 'NO_RIDERS' || d.outcome === 'EXHAUSTED'
    ).length;

    if (noRiderAttempts > 0 || expiredCount > 0 || readyAgeSec > 45) {
      category = 'RIDER_ASSIGNMENT_DELAY';
      confidence = 0.93;
      evidence.push(`Order has been READY without an assigned rider for ${readyAgeSec}s.`);
      if (expiredCount > 0) evidence.push(`${expiredCount} rider offer(s) expired without acceptance.`);
      if (noRiderAttempts > 0) evidence.push(`${noRiderAttempts} dispatch attempt(s) found no eligible riders.`);
    } else {
      evidence.push(`Order marked READY ${readyAgeSec}s ago; active dispatch in progress.`);
    }
  } else if (ord.status === 'ACCEPTED' && ord.accepted_at) {
    const prepElapsed = Math.floor((now.getTime() - ord.accepted_at.getTime()) / 1000);
    if (prepElapsed > ord.avg_prep_seconds) {
      category = 'RESTAURANT_PREP_DELAY';
      confidence = 0.9;
      evidence.push(
        `Kitchen preparation elapsed (${prepElapsed}s) exceeds expected prep time (${ord.avg_prep_seconds}s).`
      );
    } else {
      evidence.push(`Kitchen is preparing order (${prepElapsed}s / ${ord.avg_prep_seconds}s expected).`);
    }
  } else if (ord.status === 'PICKED_UP' || (ord.status === 'READY' && ord.rider_id)) {
    const isEtaSlipped =
      ord.promised_eta_at &&
      ((ord.current_eta_at && ord.current_eta_at.getTime() - ord.promised_eta_at.getTime() > 120_000) ||
        now.getTime() > ord.promised_eta_at.getTime());

    if (rider && !rider.is_online) {
      category = 'RIDER_TRAVEL_DELAY';
      confidence = 0.88;
      evidence.push('Assigned rider is currently offline (no GPS ping in > 60s).');
    } else if (isEtaSlipped) {
      category = 'RIDER_TRAVEL_DELAY';
      confidence = 0.85;
      evidence.push('Current ETA exceeds initial promised delivery window.');
    } else {
      evidence.push('Rider is actively en route within expected ETA window.');
    }
  } else if (ord.status === 'DELIVERED') {
    if (
      ord.delivered_at &&
      ord.promised_eta_at &&
      ord.delivered_at.getTime() - ord.promised_eta_at.getTime() > 180_000
    ) {
      if (
        ord.ready_at &&
        ord.accepted_at &&
        (ord.ready_at.getTime() - ord.accepted_at.getTime()) / 1000 > ord.avg_prep_seconds * 1.25
      ) {
        category = 'RESTAURANT_PREP_DELAY';
        confidence = 0.85;
        evidence.push('Delivered late primarily due to extended restaurant preparation duration.');
      } else {
        category = 'RIDER_TRAVEL_DELAY';
        confidence = 0.8;
        evidence.push('Delivered past promised ETA due to pickup/transit duration.');
      }
    } else {
      category = 'ON_TIME';
      confidence = 0.95;
      evidence.push('Order was delivered within promised ETA.');
    }
  }

  await pool.query(
    `INSERT INTO delay_classifications (order_id, category, confidence, evidence)
     VALUES ($1, $2, $3, $4)`,
    [orderId, category, confidence.toFixed(2), JSON.stringify(evidence)]
  );

  return { category, confidence, evidence };
}
