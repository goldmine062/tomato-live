-- 001_initial_schema.sql
-- Tomato Live transactional schema with DB-enforced invariants

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('customer', 'restaurant', 'rider', 'admin')),
  password_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Customers
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Restaurants
CREATE TABLE IF NOT EXISTS restaurants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  avg_prep_seconds INT NOT NULL DEFAULT 600 CHECK (avg_prep_seconds > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Riders (DB-level capacity invariant)
CREATE TABLE IF NOT EXISTS riders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  capacity INT NOT NULL DEFAULT 2 CHECK (capacity >= 1 AND capacity <= 10),
  active_deliveries INT NOT NULL DEFAULT 0 CHECK (active_deliveries >= 0 AND active_deliveries <= capacity),
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen_at TIMESTAMPTZ,
  current_lat DOUBLE PRECISION CHECK (current_lat IS NULL OR current_lat BETWEEN -90 AND 90),
  current_lng DOUBLE PRECISION CHECK (current_lng IS NULL OR current_lng BETWEEN -180 AND 180),
  last_ping_at TIMESTAMPTZ,
  last_ping_seq BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_riders_online_last_seen
  ON riders (is_online, last_seen_at)
  WHERE is_online = TRUE;

-- 5. Orders (DB-level payment-before-accept invariant)
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id),
  rider_id UUID REFERENCES riders(id),
  status TEXT NOT NULL DEFAULT 'PLACED'
    CHECK (status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')),
  payment_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (payment_status IN ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED')),
  total NUMERIC(12, 2) NOT NULL CHECK (total >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  surge_multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.00 CHECK (surge_multiplier >= 1.00),
  dropoff_lat DOUBLE PRECISION NOT NULL CHECK (dropoff_lat BETWEEN -90 AND 90),
  dropoff_lng DOUBLE PRECISION NOT NULL CHECK (dropoff_lng BETWEEN -180 AND 180),
  dropoff_address TEXT,
  promised_eta_at TIMESTAMPTZ,
  current_eta_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  ready_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_payment_before_accept CHECK (
    status IN ('PLACED', 'CANCELLED') OR payment_status IN ('SUCCEEDED', 'REFUNDED')
  )
);

CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_restaurant_status ON orders (restaurant_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders (status, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_active_rider ON orders (rider_id)
  WHERE status IN ('READY', 'PICKED_UP');

-- 6. Order Items
CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  quantity INT NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items (order_id);

-- 7. Idempotency Keys (scoped per customer)
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
  response_code INT,
  response_body JSONB,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (customer_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_expires_at ON idempotency_keys (expires_at);

-- 8. Payments
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  provider_event_id TEXT UNIQUE,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Payment Webhook Events (deduplication by event_id)
CREATE TABLE IF NOT EXISTS payment_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  payload_hash TEXT NOT NULL,
  signature_timestamp BIGINT NOT NULL,
  processing_status TEXT NOT NULL CHECK (processing_status IN ('PROCESSED', 'REJECTED', 'IGNORED_DUPLICATE')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Sampled Rider Locations (never unbounded every-5s raw dump)
CREATE TABLE IF NOT EXISTS rider_locations (
  id BIGSERIAL PRIMARY KEY,
  rider_id UUID NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rider_locations_rider_time ON rider_locations (rider_id, recorded_at DESC);

-- 11. Dispatch Attempts
CREATE TABLE IF NOT EXISTS dispatch_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  attempt_no INT NOT NULL CHECK (attempt_no >= 1),
  search_radius_m INT NOT NULL CHECK (search_radius_m > 0),
  candidates_found INT NOT NULL DEFAULT 0 CHECK (candidates_found >= 0),
  outcome TEXT NOT NULL CHECK (outcome IN ('OFFER_SENT', 'NO_RIDERS', 'ALREADY_ASSIGNED', 'EXHAUSTED', 'FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dispatch_attempts_order ON dispatch_attempts (order_id, attempt_no);

-- 12. Rider Offers (DB-level single pending / single accepted offer per order)
CREATE TABLE IF NOT EXISTS rider_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  rider_id UUID NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  attempt_no INT NOT NULL CHECK (attempt_no >= 1),
  distance_meters DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (distance_meters >= 0),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACCEPTED', 'EXPIRED', 'DECLINED', 'CANCELLED')),
  expires_at TIMESTAMPTZ NOT NULL,
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_order_pending_offer
  ON rider_offers (order_id) WHERE status = 'PENDING';

CREATE UNIQUE INDEX IF NOT EXISTS uq_order_accepted_offer
  ON rider_offers (order_id) WHERE status = 'ACCEPTED';

CREATE INDEX IF NOT EXISTS idx_rider_offers_rider_pending
  ON rider_offers (rider_id, status, expires_at);

CREATE INDEX IF NOT EXISTS idx_rider_offers_pending_expiry
  ON rider_offers (expires_at) WHERE status = 'PENDING';

-- 13. Rider Assignments (DB-level single active/completed assignment per order)
CREATE TABLE IF NOT EXISTS rider_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  rider_id UUID NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  offer_id UUID NOT NULL REFERENCES rider_offers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'CANCELLED')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_order_assignment
  ON rider_assignments (order_id) WHERE status IN ('ACTIVE', 'COMPLETED');

CREATE INDEX IF NOT EXISTS idx_rider_assignments_rider_active
  ON rider_assignments (rider_id) WHERE status = 'ACTIVE';

-- 14. Tracking Events (append-only audit + SSE replay log)
CREATE TABLE IF NOT EXISTS tracking_events (
  id BIGSERIAL PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tracking_events_order_id ON tracking_events (order_id, id);

-- 15. Transactional Outbox Events
CREATE TABLE IF NOT EXISTS outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type TEXT NOT NULL,
  aggregate_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PUBLISHED', 'FAILED')),
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending
  ON outbox_events (next_attempt_at, created_at)
  WHERE status = 'PENDING';

-- 16. Delay Classifications
CREATE TABLE IF NOT EXISTS delay_classifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (
    category IN (
      'RESTAURANT_PREP_DELAY',
      'RIDER_ASSIGNMENT_DELAY',
      'RIDER_TRAVEL_DELAY',
      'CUSTOMER_DELAY',
      'PAYMENT_DELAY',
      'SYSTEM_DELAY',
      'ON_TIME',
      'UNKNOWN'
    )
  ),
  confidence NUMERIC(3, 2) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  evidence JSONB NOT NULL,
  classified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_delay_classifications_order ON delay_classifications (order_id, classified_at DESC);
