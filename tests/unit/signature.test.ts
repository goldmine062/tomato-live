import { describe, expect, it } from 'vitest';
import {
  computeWebhookSignature,
  verifyWebhookSignature
} from '../../src/modules/payments/signature';

describe('Payment Webhook HMAC Verification', () => {
  const secret = 'whsec_aiopen_r2_test';
  const rawBody = JSON.stringify({
    id: 'evt_1',
    type: 'payment.succeeded',
    data: { order_id: '00000000-0000-0000-0000-000000000001', amount: 250 }
  });

  it('accepts valid HMAC-SHA256 signature within tolerance', () => {
    const ts = 1700000000;
    const v1 = computeWebhookSignature(secret, ts, rawBody);
    const res = verifyWebhookSignature({
      headerValue: `t=${ts},v1=${v1}`,
      rawBody,
      secret,
      toleranceSeconds: 300,
      nowUnixSeconds: ts + 10
    });
    expect(res).toEqual({ valid: true, timestamp: ts });
  });

  it('rejects forged signature or tampered payload', () => {
    const ts = 1700000000;
    const v1 = computeWebhookSignature(secret, ts, rawBody);

    const tampered = verifyWebhookSignature({
      headerValue: `t=${ts},v1=${v1}`,
      rawBody: rawBody.replace('250', '999'),
      secret,
      toleranceSeconds: 300,
      nowUnixSeconds: ts + 5
    });
    expect(tampered.valid).toBe(false);

    const forged = verifyWebhookSignature({
      headerValue: `t=${ts},v1=${'a'.repeat(64)}`,
      rawBody,
      secret,
      toleranceSeconds: 300,
      nowUnixSeconds: ts + 5
    });
    expect(forged.valid).toBe(false);
  });

  it('rejects stale or malformed headers', () => {
    const ts = 1700000000;
    const v1 = computeWebhookSignature(secret, ts, rawBody);

    const stale = verifyWebhookSignature({
      headerValue: `t=${ts},v1=${v1}`,
      rawBody,
      secret,
      toleranceSeconds: 300,
      nowUnixSeconds: ts + 301
    });
    expect(stale.valid).toBe(false);

    const malformed = verifyWebhookSignature({
      headerValue: 'bad-header',
      rawBody,
      secret,
      toleranceSeconds: 300,
      nowUnixSeconds: ts
    });
    expect(malformed.valid).toBe(false);
  });
});
