# Tomato Live — Order Dispatch & Live Tracking Backend

Production-oriented modular monolith backend for **Tomato Live**, built with **Node.js 20, TypeScript, Fastify, PostgreSQL 16, Redis 7, BullMQ, and Zod**, packaged to run completely inside **Docker & Docker Compose**.

---

## Architecture Overview

- **Modular Monolith (`src/modules/*`):**
  - `auth` — JWT verification, RBAC (`customer`, `restaurant`, `rider`, `admin`), ownership checks.
  - `orders` — Idempotent order creation (`Idempotency-Key`), strict Option A state machine (`PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED` + `CANCELLED`).
  - `payments` — Raw-body HMAC-SHA256 webhook verification, replay protection, event deduplication (`payment_webhook_events`).
  - `locations` — 5-second rider GPS ingestion into Redis `GEO` + `ZSET` + PostgreSQL monotonic state, 60-second offline reaper, sampled history.
  - `dispatch` — Async queue-driven nearest-rider matching, 30-second offer TTL + cascade, route batching (2 orders), surge scoring, deadlock-free atomic acceptance.
  - `queue` — PostgreSQL Transactional Outbox relay (`FOR UPDATE SKIP LOCKED`) + BullMQ workers (`dispatch-order`, `offer-timeout`).
  - `tracking` — Multiplexed Redis Pub/Sub → SSE gateway (`GET /api/orders/:id/track`) with `Last-Event-ID` replay and dynamic road-adjusted ETA.
  - `support` — Grounded read-only tool-calling (`POST /api/support/ask`) supporting optional OpenAI / Gemini adapters and an offline deterministic rule-based fallback + ops delay classifier.
  - `eval` — Environment-gated `POST /api/eval/actors` test seeding hook.

See [ARCHITECTURE.md](ARCHITECTURE.md) and [docs/SECURITY_THREAT_MODEL.md](docs/SECURITY_THREAT_MODEL.md) for full architecture diagrams and threat analysis.

---

## Feature Status

| Area | Status | Notes |
|---|---|---|
| **M1** Auth, RBAC, Validation & Error Format | Done & Verified | JWT (`customer`, `restaurant`, `rider`, `admin`), Zod schemas, uniform `{error:{code,message,request_id}}` |
| **M2** Order State Machine & Idempotency | Done & Verified | Strict Option A (`PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED` + `CANCELLED`), `Idempotency-Key` |
| **M3** Rider Locations & Offline Expiry | Done & Verified | 5s pings, Redis `GEO` + `ZSET` w/ Postgres fallback, monotonic ping guard, 60s offline reaper |
| **M4** Async Dispatch & Race Safety | Done & Verified | Outbox → BullMQ worker, 30s offer timeout cascade, `0` double assignments, capacity `CHECK` |
| **M5** Live SSE Tracking & ETA | Done & Verified | `GET /api/orders/:id/track`, Redis Pub/Sub, `Last-Event-ID` replay, heartbeats, dynamic ETA |
| **M6** Signed Payment Webhook | Done & Verified | Raw-body HMAC-SHA256 `timingSafeEqual`, 300s replay guard, `event_id` deduplication |
| **M7** Grounded AI Support & Delay Classifier | Done & Verified | Read-only tool layer, deterministic offline fallback + optional OpenAI/Gemini adapters |
| **G1** Integration & Concurrency Race Tests | Done & Verified | 12/12 Vitest files, 33/33 tests passing inside Docker (covers all 9 race scenarios) |
| **G2** Load Simulator (100 riders / 200 & 300 orders) | Done & Verified | 100% assigned & delivered, `0` double assignments, `0` capacity violations |
| **B1–B3** Batching, Surge Scoring & Rate Limiting | Done & Verified | 2-order route compatibility check, zone surge ratio, Redis-backed `429` rate limit |
| **Status Dashboard (`GET /`)** | Done | Live HTML dashboard for browsers (`/health` + `/api/public/stats`) & JSON index for API clients |

---

## Test Logins & Actor Seeding

No static user passwords are hardcoded in the repository. On evaluation deployments (`ENABLE_EVAL_ENDPOINTS=true`), mint fresh authenticated `customer`, `restaurant`, and `rider` JWT tokens on demand via:

```bash
curl -X POST https://tomato-live-api-production-5045842a.up.railway.app/api/eval/actors \
  -H "Content-Type: application/json" \
  -d '{"riders":3,"restaurants":1,"customers":2,"near":{"lat":26.8467,"lng":80.9462},"rider_capacity":2}'
```

For webhook signing tests on evaluation deployments, `PAYMENT_WEBHOOK_SECRET` is set to `whsec_aiopen_r2_test`.

---

## AI Usage Log

- **Development assistance:** AI coding assistance (Antigravity) was used for architecture documentation, TypeScript/Fastify module scaffolding, SQL constraint drafting, test suite creation, and debugging Docker/BullMQ/rate-limit issues. All code, migrations, concurrency invariants, and test runs were executed and verified in Docker and on Railway.
- **Runtime AI (`POST /api/support/ask`):** Zero LLM API keys are committed to the repo. When `OPENAI_API_KEY` or `GEMINI_API_KEY` is unset, the endpoint runs a deterministic rule-based engine over the exact same read-only backend tools; when configured, LLM adapters are strictly tool-grounded and backend ownership is enforced before any tool runs.

---

## Quick Start (100% Dockerized — No Local Node/Python Required)

### 1. Start PostgreSQL, Redis, Migrations, API & Async Worker
```bash
docker compose up --build -d
```
- API base URL: `http://localhost:3000`
- OpenAPI / Swagger UI: `http://localhost:3000/docs`
- Health check: `http://localhost:3000/health`

### 2. Run Typecheck, Lint, Unit, Integration & Concurrency Tests
```bash
docker compose --profile test run --rm tests
```

### 3. Run the Load Simulator (100 Moving Riders, 200+ Orders)
Default (200 orders, 100 riders):
```bash
docker compose --profile sim run --rm simulator
```
Evaluation stress profile (300 orders in 2 minutes, 100 riders):
```bash
SIM_ORDERS=300 SIM_RIDERS=100 SIM_DURATION_SECONDS=120 docker compose --profile sim run --rm simulator
```

### 4. Tear Down & Reset Volumes
```bash
docker compose down -v
```

---

## Database Schema & Invariants (`migrations/001_initial_schema.sql`)

Key correctness rules enforced directly in PostgreSQL:
- **Payment-before-Accept (`orders`):** `CHECK (status IN ('PLACED', 'CANCELLED') OR payment_status IN ('SUCCEEDED', 'REFUNDED'))`
- **Rider Capacity (`riders`):** `CHECK (active_deliveries >= 0 AND active_deliveries <= capacity)`
- **Single Active/Completed Assignment (`rider_assignments`):** `CREATE UNIQUE INDEX uq_active_order_assignment ON rider_assignments(order_id) WHERE status IN ('ACTIVE', 'COMPLETED')`
- **Single Pending / Accepted Offer per Order (`rider_offers`):** Partial unique indexes `uq_order_pending_offer` and `uq_order_accepted_offer`
- **Payment Event Deduplication (`payment_webhook_events`):** `event_id TEXT PRIMARY KEY`
- **Customer-Scoped Idempotency (`idempotency_keys`):** `UNIQUE (customer_id, idempotency_key)`

---

## Order Lifecycle & Payment Semantics (Option A)

1. `POST /api/orders` (with `Idempotency-Key`) creates an order in `PLACED` with `payment_status = 'PENDING'`.
2. `POST /api/payments/webhook` (`payment.succeeded`) verifies HMAC-SHA256, updates `payment_status = 'SUCCEEDED'`, and leaves `orders.status = 'PLACED'`.
3. The owning restaurant explicitly transitions `PLACED → ACCEPTED` via `POST /api/orders/:id/status`. Unpaid `ACCEPTED` attempts fail with `409 PAYMENT_REQUIRED`; repeated `ACCEPTED` calls while already `ACCEPTED` return `200 OK` idempotently.
4. `ACCEPTED → READY` commits `outbox_events('ORDER_READY')` in the same DB transaction; the async worker dispatches offers without blocking HTTP.
5. Assigned rider marks `READY → PICKED_UP → DELIVERED` (releasing rider `active_deliveries` capacity atomically).

---

## API Examples

### Seed Actors (`ENABLE_EVAL_ENDPOINTS=true`)
```bash
curl -X POST http://localhost:3000/api/eval/actors \
  -H "Content-Type: application/json" \
  -d '{"riders":5,"restaurants":2,"customers":3,"near":{"lat":26.8467,"lng":80.9462},"rider_capacity":2}'
```

### Create Order (Idempotent)
```bash
curl -X POST http://localhost:3000/api/orders \
  -H "Authorization: Bearer <CUSTOMER_JWT>" \
  -H "Idempotency-Key: order-001" \
  -H "Content-Type: application/json" \
  -d '{"restaurant_id":"<REST_ID>","items":[{"name":"Biryani","quantity":1,"unit_price":250}],"dropoff":{"lat":26.855,"lng":80.955}}'
```

### Subscribe to Live SSE Tracking
```bash
curl -N -H "Authorization: Bearer <CUSTOMER_JWT>" \
  http://localhost:3000/api/orders/<ORDER_ID>/track
```

### Ask AI Support
```bash
curl -X POST http://localhost:3000/api/support/ask \
  -H "Authorization: Bearer <CUSTOMER_JWT>" \
  -H "Content-Type: application/json" \
  -d '{"order_id":"<ORDER_ID>","question":"Where is my order and why is it late?"}'
```

---

## Technical Walkthrough Q&A

### Q1. How do you prevent two riders from getting the same order?
1. **At-most-one pending/accepted offer:** Partial unique indexes `uq_order_pending_offer` and `uq_order_accepted_offer` on `rider_offers(order_id)` prevent multiple active or accepted offers for one order.
2. **Canonical row locking:** Both `dispatchOrderAttempt` and `acceptRiderOffer` acquire `SELECT ... FROM orders WHERE id = $1 FOR UPDATE` before modifying assignment state, checking `order.status === 'READY' && order.rider_id === null`.
3. **Unique assignment ledger:** `rider_assignments` has `uq_active_order_assignment` (`UNIQUE(order_id) WHERE status IN ('ACTIVE', 'COMPLETED')`), making double assignment physically impossible in PostgreSQL even under concurrent workers or simultaneous accept requests.

### Q2. What happens when a rider accepts an offer after its timeout?
Offer expiration is evaluated deterministically against PostgreSQL's `NOW()` inside `acceptRiderOffer` (`SELECT ..., (expires_at > NOW()) AS is_unexpired ... FOR UPDATE`). Even if the rider hits `/accept` 1 millisecond after `expires_at` and before the 30-second BullMQ delayed job runs, the accept transaction sees `is_unexpired = false`, commits `rider_offers.status = 'EXPIRED'`, emits an outbox retry event if the order is still `READY`, and returns **`410 GONE` (`OFFER_EXPIRED`)** to the rider.

### Q3. How do location writes scale when riders ping every five seconds?
- Latest rider coordinates and last-seen timestamps are written to **Redis `GEOADD` + `HSET` + `ZSET`** in a single pipeline, supporting O(log N) geospatial radius lookups and 60-second staleness filtering at hundreds/thousands of pings per second.
- Historical rows in PostgreSQL `rider_locations` are **sampled** (at most once every 30 seconds per rider) rather than appending every 5-second ping, preventing unbounded multi-GB/day WAL and table bloat.
- PostgreSQL `riders.current_lat/lng` retains the latest coordinate as a resilient fallback if Redis restarts.

### Q4. How do you ensure rider capacity is never exceeded?
1. **Canonical lock serialization:** `acceptRiderOffer` locks `orders -> riders -> rider_offers` (`FOR UPDATE`), so concurrent acceptances for the same rider serialize on the rider's row lock and verify `rider.active_deliveries < rider.capacity` before incrementing `active_deliveries = active_deliveries + 1`.
2. **Database CHECK constraint:** `riders` enforces `CHECK (active_deliveries >= 0 AND active_deliveries <= capacity)`, guaranteeing any race bug would be rejected by PostgreSQL itself.
3. Capacity is decremented (`GREATEST(active_deliveries - 1, 0)`) atomically inside `transitionOrderStatus` when the order reaches `DELIVERED` or `CANCELLED`.

### Q5. What happens if the worker crashes after creating an offer?
The offer row is already persisted in PostgreSQL with `expires_at = NOW() + 30s`. If the worker crashes before or during execution of the delayed BullMQ `offer-timeout` job, two recovery paths exist:
1. BullMQ stalls and retries the job on surviving/restarted workers.
2. A periodic 5-second `sweepExpiredOffers()` loop scans `rider_offers WHERE status = 'PENDING' AND expires_at <= NOW()`, atomically marks them `EXPIRED`, and re-enqueues `dispatch-order` for the next nearest rider.

### Q6. How do you guarantee payment webhook idempotency?
`POST /api/payments/webhook` locks the target order `FOR UPDATE` and inserts the provider `event_id` into `payment_webhook_events` (`event_id TEXT PRIMARY KEY`) using `ON CONFLICT (event_id) DO NOTHING`. Concurrent or replayed deliveries with the same `event_id` conflict on the primary key, verify `payload_hash` matches, and return `200 OK { received: true, duplicate: true }` without re-updating `payments`, `orders`, or `tracking_events`.

### Q7. How do you ensure a customer never receives another customer's tracking information?
1. Every tracking request (`GET /api/orders/:id/track`) and support request (`POST /api/support/ask`) requires a verified JWT (`authenticate`).
2. Before opening an SSE stream, replaying `tracking_events`, subscribing to Redis `tracking:order:${orderId}`, or invoking any AI support tool, the backend queries `orders.customer_id` and verifies `order.customer_id === request.actor.actor_id` (returning `403 FORBIDDEN` otherwise).

---

## Configuration & Deployment Notes

- Copy `.env.example` to `.env` for custom overrides.
- **Production checklist:**
  - Set `NODE_ENV=production`
  - Set `ENABLE_EVAL_ENDPOINTS=false`
  - Set a strong random `JWT_SECRET` (32+ chars) and real `PAYMENT_WEBHOOK_SECRET` (use `whsec_aiopen_r2_test` for automated evaluation deployments)
  - Configure `CORS_ORIGIN` to your allowed frontend domains.

## Known Limitations & Future Improvements
- **ETA model:** Uses Haversine distance × `1.35` road tortuosity factor and configurable `AVG_RIDER_SPEED_KMH` (`22 km/h`) rather than live road-graph routing (OSRM/Google Maps Directions) — easily swappable behind `calculateOrderEta`.
- **Single-city GEO index:** `riders:geo` uses one Redis key; multi-city scaling would shard GEO keys by `city_id`.
- **Horizontal SSE scaling:** Redis Pub/Sub already supports multiple `api` replicas behind a load balancer with sticky or stateless SSE connections.
