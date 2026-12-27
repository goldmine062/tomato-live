import { z } from 'zod';

const envBoolean = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((val) => val === 'true' || val === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('*'),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),

  JWT_SECRET: z.string().min(16),
  JWT_EXPIRES_IN: z.string().default('12h'),

  PAYMENT_WEBHOOK_SECRET: z.string().min(8).default('whsec_aiopen_r2_test'),
  WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().positive().default(300),

  ENABLE_EVAL_ENDPOINTS: envBoolean,
  RUN_EMBEDDED_WORKER: envBoolean,

  LOCATION_PING_INTERVAL_SECONDS: z.coerce.number().int().positive().default(5),
  RIDER_OFFLINE_THRESHOLD_SECONDS: z.coerce.number().int().positive().default(60),

  DISPATCH_SEARCH_RADIUS_METERS: z.coerce.number().int().positive().default(5000),
  DISPATCH_MAX_RADIUS_METERS: z.coerce.number().int().positive().default(15000),
  DISPATCH_OFFER_TTL_SECONDS: z.coerce.number().int().positive().default(30),
  DISPATCH_MAX_ATTEMPTS: z.coerce.number().int().positive().default(10),

  DEFAULT_RIDER_CAPACITY: z.coerce.number().int().min(1).max(10).default(2),
  AVG_RIDER_SPEED_KMH: z.coerce.number().positive().default(22),
  DEFAULT_PREP_TIME_SECONDS: z.coerce.number().int().positive().default(600),

  ENABLE_BATCHING: envBoolean,
  ENABLE_SURGE_SCORING: envBoolean,
  RATE_LIMIT_MAX_RPM: z.coerce.number().int().positive().default(600),

  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash')
});

export type AppConfig = z.infer<typeof envSchema>;

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (cachedConfig) return cachedConfig;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  cachedConfig = parsed.data;
  return cachedConfig;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}
