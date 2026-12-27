# Tomato Live — Architecture & Engineering Specification (Updated)

This specification reflects the confirmed engineering decisions while preserving 100% of the original Tomato Live API contracts, test hooks, and evaluation checklist.

## Confirmed Engineering Decisions
1. **100% Containerized Runtime (Docker & Docker Compose):** API, async workers, PostgreSQL 16, Redis 7, migrations, automated tests, and the load simulator all run in Docker containers without requiring local Node.js or Python.
2. **Payment Webhook — Strict Option A:** `POST /api/payments/webhook` updates `payment_status = 'SUCCEEDED'` and leaves `orders.status = 'PLACED'`. The restaurant must explicitly transition `PLACED -> ACCEPTED` (rejected if unpaid; idempotent `200 OK` on repeated `ACCEPTED` calls while in `ACCEPTED`). Dispatch begins only upon `ACCEPTED -> READY`. No automatic acceptance or `AUTO_ACCEPT_ON_PAYMENT` flag exists.
3. **AI Support — Optional LLM + Deterministic Fallback:** Supports optional `OPENAI_API_KEY` and `GEMINI_API_KEY` function-calling adapters plus an offline deterministic rule-based engine. Both paths use the exact same backend read-only tools and enforce customer ownership before tool invocation.

---

## 1. Updated Architecture (Container Topology & Modules)

```mermaid
flowchart TB
    subgraph DockerCompose["Docker Compose Network"]
        API["api container (Fastify HTTP + SSE + /docs)"]
        Worker["worker container (BullMQ Dispatch, 30s Timeout, 60s Offline Reaper, Outbox Relay)"]
        Migrate["migrate init container (SQL Migrations)"]
        PG[("postgres:16-alpine")]
        Redis[("redis:7-alpine")]
        Tests["tests profile container (Vitest + Supertest)"]
        Sim["simulator profile container (200/300-order load gen)"]
    end

    Migrate -->|"Up migrations"| PG
    API -->|"ACID TX + Outbox"| PG
    API -->|"GEO / PubSub / RateLimit"| Redis
    Worker -->|"Outbox poll + FOR UPDATE TX"| PG
    Worker -->|"GEOSEARCH / BullMQ / PubSub"| Redis
    Tests -->|"HTTP/SSE + DB invariant assertions"| API
    Tests --> PG
    Tests --> Redis
    Sim -->|"HTTP/SSE"| API
```

### Reproducible Docker Commands
- Start full stack: `docker compose up --build -d`
- Run unit, integration & concurrency tests: `docker compose --profile test run --rm tests`
- Run 200-order / 100-rider (or 300-order / 2-min) simulator: `docker compose --profile sim run --rm simulator`
- Clean reset: `docker compose down -v`

### AI Support Tool-Calling Architecture (`support` module)
1. **Ownership Gate (Backend):** Verifies JWT (`customer` owns `order_id`, or `admin`) before executing any tool.
2. **Read-Only Tool Layer:**
   - `get_order_status(order_id)`
   - `get_rider_location(order_id)`
   - `get_order_eta(order_id)`
   - `get_order_timeline(order_id)`
   - `get_restaurant_preparation_status(order_id)`
   - `classify_delay(order_id)`
3. **Engine Router:**
   - `OPENAI_API_KEY` set -> OpenAI tool-calling adapter
   - Else `GEMINI_API_KEY` set -> Gemini function-calling adapter
   - Else (or on external API failure) -> Deterministic rule-based engine using the exact same tools
   - Groundedness guarantee: response fields `order_status`, `eta`, and `delay_classification` are always populated directly from tool outputs, never LLM text generation.

---

## 2. Updated Order State Machine (Option A)

```mermaid
stateDiagram-v2
    [*] --> PLACED: POST /api/orders (Idempotency-Key)
    PLACED --> PLACED: Payment Webhook (payment_status = SUCCEEDED; status stays PLACED)
    PLACED --> ACCEPTED: Restaurant/Admin accepts (requires payment_status = SUCCEEDED)
    ACCEPTED --> ACCEPTED: Repeated accept by owning Restaurant/Admin (Idempotent 200 OK)
    ACCEPTED --> READY: Restaurant/Admin marks ready -> Transactional Outbox -> Async Dispatch
    READY --> PICKED_UP: Assigned Rider/Admin confirms pickup
    PICKED_UP --> DELIVERED: Assigned Rider/Admin confirms delivery (frees capacity)
    PLACED --> CANCELLED: Customer/Restaurant/Admin
    ACCEPTED --> CANCELLED: Customer/Restaurant/Admin
    READY --> CANCELLED: Restaurant/Admin (voids pending offers, frees rider if assigned)
    PICKED_UP --> CANCELLED: Admin override only (frees rider capacity)
```

### Updated Transition Rules
- `PLACED -> ACCEPTED`:
  - Requires `payment_status === 'SUCCEEDED'`; otherwise returns `409 CONFLICT` (`PAYMENT_REQUIRED`).
  - Allowed actors: owning `restaurant`, `admin`.
- `ACCEPTED -> ACCEPTED`:
  - Idempotent no-op for owning `restaurant` or `admin` when `payment_status === 'SUCCEEDED'`; returns `200 OK` with current order JSON without modifying `accepted_at` or emitting duplicate tracking events.
  - Note: Once an order progresses to `READY`, `PICKED_UP`, `DELIVERED`, or `CANCELLED`, calling `status: "ACCEPTED"` returns `409 INVALID_STATE_TRANSITION`.
- `ACCEPTED -> READY`:
  - Enqueues `ORDER_READY` into `outbox_events` in the same DB transaction; BullMQ dispatch runs asynchronously outside HTTP.

---

## 3. Database Schema Updates

- `orders` table enforces at the database level:
  ```sql
  CHECK (status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'))
  CHECK (payment_status IN ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED'))
  CHECK (status IN ('PLACED', 'CANCELLED') OR payment_status = 'SUCCEEDED')
  ```
  This PostgreSQL `CHECK` constraint makes it structurally impossible for any order to reach `ACCEPTED`, `READY`, `PICKED_UP`, or `DELIVERED` without `payment_status = 'SUCCEEDED'`.
- `riders` table enforces:
  ```sql
  CHECK (capacity >= 1 AND capacity <= 10)
  CHECK (active_deliveries >= 0 AND active_deliveries <= capacity)
  ```
- `rider_assignments` partial unique index:
  ```sql
  CREATE UNIQUE INDEX uq_active_order_assignment
    ON rider_assignments(order_id) WHERE status IN ('ACTIVE', 'COMPLETED');
  ```
- `rider_offers` partial unique indexes:
  ```sql
  CREATE UNIQUE INDEX uq_order_pending_offer ON rider_offers(order_id) WHERE status = 'PENDING';
  CREATE UNIQUE INDEX uq_order_accepted_offer ON rider_offers(order_id) WHERE status = 'ACCEPTED';
  ```
- `payment_webhook_events`: `event_id TEXT PRIMARY KEY` guarantees single-processing of payment events.

---

## 4. Updated API Contracts (Preserving Original Brief & Test Hooks)

All mandatory routes and test hooks remain unchanged:
- `POST /api/orders` (requires `Idempotency-Key` header) -> returns `{ id, status, payment_status, total, ... }`
- `POST /api/orders/:id/status` -> `{ status: "ACCEPTED" | "READY" | "PICKED_UP" | "DELIVERED" | "CANCELLED", reason? }`:
  - `PLACED -> ACCEPTED` rejects with `409 PAYMENT_REQUIRED` if `payment_status !== 'SUCCEEDED'`
  - `ACCEPTED -> ACCEPTED` returns `200 OK` idempotently for owning restaurant/admin
  - `ACCEPTED -> READY` queues async dispatch and returns `200 OK`
- `POST /api/payments/webhook` -> verifies `X-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`, sets `payment_status = 'SUCCEEDED'`, keeps `status = 'PLACED'`
- `POST /api/riders/:id/location`
- `GET /api/riders/:id/offers` -> `{ "offers": [{ "offer_id", "order_id" }] }`
- `POST /api/riders/:id/offers/:offerId/accept`
- `GET /api/orders/:id` -> includes `id`, `status`, `total`
- `GET /api/orders/:id/track` (SSE)
- `POST /api/support/ask` -> `{ answer, order_status, delay_classification: { category, confidence, evidence }, provider, tools_used }`
- `POST /api/eval/actors` (env-gated via `ENABLE_EVAL_ENDPOINTS`)
- `GET /docs` (OpenAPI 3.1 Swagger UI)

---

## 5. Updated Test & Simulator Plan (Containerized)

1. **Unit Tests (`tests/unit`):**
   - State machine legal & illegal transitions, including unpaid `PLACED -> ACCEPTED` rejection and idempotent `ACCEPTED -> ACCEPTED`.
   - HMAC signature parsing, timing-safe check, replay timestamp window.
   - ETA calculation & unavailable-GPS handling.
   - Deterministic AI support engine & delay classification (offline, zero API keys).
2. **Integration Tests (`tests/integration`):**
   - Full lifecycle (`PLACED` -> webhook `payment_status=SUCCEEDED` -> `ACCEPTED` -> `READY` -> dispatch offer -> accept -> `PICKED_UP` -> `DELIVERED`).
   - Repeated `ACCEPTED` idempotency verification.
   - Payment webhook forgery, stale timestamp, wrong amount, duplicate replay.
   - AI support ownership isolation (`403` on other customer's order) & offline deterministic tool-calling assertions.
   - Role checks, IDOR checks, `/api/eval/actors` disabled-in-prod guard, SSE streaming & reconnection.
3. **Concurrency Tests (`tests/concurrency`):**
   - 2 workers dispatching same order simultaneously.
   - 2 riders accepting same offer; 1 rider accepting 2 offers concurrently; capacity-boundary race.
   - Accept at/after 30s expiration; worker crash recovery; duplicate webhooks; concurrent identical `Idempotency-Key` requests.
4. **Containerized Load Simulator (`tests/simulator`):**
   - Runs inside Docker against `http://api:3000` (200 orders + 100 moving riders, plus 300 orders in 2 minutes eval profile) verifying 0 double assignments and 0 capacity violations.
