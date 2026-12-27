import crypto from 'crypto';
import { PoolClient } from 'pg';
import { AppError } from '../../common/errors';
import { getConfig } from '../../config/env';
import { withTransaction } from '../../db/pool';
import { publishTrackingEvent } from '../tracking/pubsub';
import { verifyWebhookSignature } from './signature';

export interface PaymentWebhookPayload {
  id: string;
  type: string;
  data: {
    order_id: string;
    amount: number;
    currency?: string;
  };
}

export async function processPaymentWebhook(params: {
  signatureHeader: string | undefined;
  rawBody: string | Buffer;
  payload: PaymentWebhookPayload;
}): Promise<{ received: true; duplicate?: boolean; status?: string }> {
  const config = getConfig();
  const verification = verifyWebhookSignature({
    headerValue: params.signatureHeader,
    rawBody: params.rawBody,
    secret: config.PAYMENT_WEBHOOK_SECRET,
    toleranceSeconds: config.WEBHOOK_TOLERANCE_SECONDS
  });

  if (!verification.valid) {
    throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', verification.reason);
  }

  const payloadHash = crypto
    .createHash('sha256')
    .update(Buffer.isBuffer(params.rawBody) ? params.rawBody : Buffer.from(params.rawBody, 'utf8'))
    .digest('hex');

  const { id: eventId, type, data } = params.payload;

  const txOutcome = await withTransaction(async (client: PoolClient) => {
    // 1. Check order existence and lock it first
    const orderRes = await client.query<{
      id: string;
      status: string;
      payment_status: string;
      total: string;
      currency: string;
    }>('SELECT id, status, payment_status, total, currency FROM orders WHERE id = $1 FOR UPDATE', [
      data.order_id
    ]);

    const order = orderRes.rows[0];
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Target order not found for payment webhook');
    }

    // 2. Deduplicate event_id atomically
    const insertEvent = await client.query<{ event_id: string }>(
      `INSERT INTO payment_webhook_events (
         event_id, event_type, order_id, payload_hash, signature_timestamp, processing_status
       ) VALUES ($1, $2, $3, $4, $5, 'PROCESSED')
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [eventId, type, order.id, payloadHash, verification.timestamp]
    );

    if (insertEvent.rows.length === 0) {
      const existingEvt = await client.query<{ payload_hash: string }>(
        'SELECT payload_hash FROM payment_webhook_events WHERE event_id = $1',
        [eventId]
      );
      if (existingEvt.rows[0] && existingEvt.rows[0].payload_hash !== payloadHash) {
        throw new AppError(
          409,
          'WEBHOOK_EVENT_CONFLICT',
          'Webhook event ID reused with different payload'
        );
      }
      return { duplicate: true, orderId: order.id, emitEvent: false };
    }

    if (type !== 'payment.succeeded') {
      // Acknowledge non-target event types safely after recording event_id
      return { duplicate: false, orderId: order.id, emitEvent: false };
    }

    // 3. Validate amount & currency against DB order
    const expectedTotal = Number(order.total);
    const receivedAmount = Number(data.amount);
    if (Math.abs(expectedTotal - receivedAmount) > 0.009) {
      throw new AppError(
        400,
        'PAYMENT_AMOUNT_MISMATCH',
        `Payment amount ${receivedAmount} does not match order total ${expectedTotal}`
      );
    }
    if (data.currency && data.currency.toUpperCase() !== order.currency.toUpperCase()) {
      throw new AppError(
        400,
        'PAYMENT_CURRENCY_MISMATCH',
        `Payment currency ${data.currency} does not match order currency ${order.currency}`
      );
    }

    // 4. If order was already cancelled before webhook arrived, mark refund needed & do NOT reopen
    if (order.status === 'CANCELLED') {
      await client.query(
        `UPDATE payments
         SET status = 'REFUNDED', provider_event_id = COALESCE(provider_event_id, $1), paid_at = NOW()
         WHERE order_id = $2`,
        [eventId, order.id]
      );
      await client.query(
        `UPDATE orders SET payment_status = 'REFUNDED', updated_at = NOW() WHERE id = $1`,
        [order.id]
      );
      await client.query(
        `INSERT INTO tracking_events (order_id, event_type, payload)
         VALUES ($1, 'order.payment_refunded_cancelled', $2)`,
        [order.id, JSON.stringify({ event_id: eventId, amount: receivedAmount })]
      );
      return { duplicate: false, orderId: order.id, emitEvent: false };
    }

    if (order.payment_status === 'SUCCEEDED') {
      await client.query(
        `UPDATE payment_webhook_events SET processing_status = 'IGNORED_DUPLICATE' WHERE event_id = $1`,
        [eventId]
      );
      return { duplicate: true, orderId: order.id, emitEvent: false };
    }

    // 5. Option A: Update payment_status = 'SUCCEEDED', keeping orders.status = 'PLACED'
    await client.query(
      `INSERT INTO payments (order_id, provider_event_id, amount, currency, status, paid_at)
       VALUES ($1, $2, $3, $4, 'SUCCEEDED', NOW())
       ON CONFLICT (order_id) DO UPDATE
       SET provider_event_id = EXCLUDED.provider_event_id,
           status = 'SUCCEEDED',
           paid_at = NOW()`,
      [order.id, eventId, expectedTotal.toFixed(2), order.currency]
    );

    await client.query(
      `UPDATE orders
       SET payment_status = 'SUCCEEDED', updated_at = NOW()
       WHERE id = $1`,
      [order.id]
    );

    const trackRes = await client.query<{ id: string }>(
      `INSERT INTO tracking_events (order_id, event_type, payload)
       VALUES ($1, 'order.payment_succeeded', $2)
       RETURNING id`,
      [order.id, JSON.stringify({ event_id: eventId, amount: expectedTotal, order_status: order.status })]
    );

    return {
      duplicate: false,
      orderId: order.id,
      emitEvent: true,
      trackingEventId: trackRes.rows[0]!.id,
      orderStatus: order.status
    };
  });

  if (txOutcome.emitEvent) {
    await publishTrackingEvent(
      txOutcome.orderId,
      'order.payment_succeeded',
      { payment_status: 'SUCCEEDED', status: txOutcome.orderStatus },
      txOutcome.trackingEventId
    );
  }

  return {
    received: true,
    ...(txOutcome.duplicate ? { duplicate: true } : {})
  };
}
