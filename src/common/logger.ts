import pino from 'pino';
import { getConfig } from '../config/env';

export function createLogger() {
  const config = getConfig();
  return pino({
    level: config.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers["x-signature"]',
        'password',
        'token',
        'secret',
        'PAYMENT_WEBHOOK_SECRET',
        'JWT_SECRET',
        'OPENAI_API_KEY',
        'GEMINI_API_KEY'
      ],
      censor: '[REDACTED]'
    }
  });
}
