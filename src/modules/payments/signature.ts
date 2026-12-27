import crypto from 'crypto';

export interface ParsedWebhookSignature {
  timestamp: number;
  v1: string;
}

export function parseWebhookSignatureHeader(headerValue: string | undefined): ParsedWebhookSignature | null {
  if (!headerValue) return null;
  const parts = headerValue.split(',').map((p) => p.trim());
  let timestamp: number | null = null;
  let v1: string | null = null;

  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === 't') {
      if (!/^\d+$/.test(val)) return null;
      timestamp = Number(val);
    } else if (key === 'v1') {
      if (!/^[0-9a-fA-F]{64}$/.test(val)) return null;
      v1 = val.toLowerCase();
    }
  }

  if (timestamp === null || v1 === null) return null;
  return { timestamp, v1 };
}

export function computeWebhookSignature(secret: string, timestamp: number, rawBody: string | Buffer): string {
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${bodyStr}`).digest('hex');
}

export function verifyWebhookSignature(options: {
  headerValue: string | undefined;
  rawBody: string | Buffer;
  secret: string;
  toleranceSeconds: number;
  nowUnixSeconds?: number;
}): { valid: true; timestamp: number } | { valid: false; reason: string } {
  const parsed = parseWebhookSignatureHeader(options.headerValue);
  if (!parsed) {
    return { valid: false, reason: 'Malformed or missing X-Signature header' };
  }

  const now = options.nowUnixSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - parsed.timestamp) > options.toleranceSeconds) {
    return { valid: false, reason: 'Webhook signature timestamp outside tolerance window' };
  }

  const expectedHex = computeWebhookSignature(options.secret, parsed.timestamp, options.rawBody);
  const providedBuf = Buffer.from(parsed.v1, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'Signature length mismatch' };
  }

  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'Invalid webhook signature' };
  }

  return { valid: true, timestamp: parsed.timestamp };
}
