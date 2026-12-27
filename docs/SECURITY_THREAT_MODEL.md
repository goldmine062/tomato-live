# Tomato Live — Security & Threat Model

## 1. Trust Boundaries
1. **External Internet / Clients → Fastify API (`api`):** Untrusted JSON inputs, Bearer JWTs, and `X-Signature`-signed webhooks enter here. Protected by Helmet headers, CORS configuration, 1 MB body limit, Redis-backed rate limiting, and Zod strict schema validation.
2. **API / Worker → PostgreSQL & Redis (`internal network`):** Trusted private Docker bridge network. All SQL queries use parameterized `$1, $2` bindings via `pg` to prevent SQL injection.
3. **Support Module → External LLM APIs (Optional OpenAI / Gemini):** Untrusted natural-language customer questions are never passed to SQL or arbitrary code. Tool execution is strictly bound to an authenticated, ownership-verified `order_id`.

## 2. STRIDE Threat Matrix & Controls

| Threat | Target | Mitigation Implemented |
|---|---|---|
| **Spoofing** | JWT endpoints & Payment Webhook | `@fastify/jwt` HS256 verification on all non-public routes; raw-body HMAC-SHA256 (`crypto.timingSafeEqual`) + 300s timestamp window on `POST /api/payments/webhook`. |
| **Tampering** | Order totals, webhook payloads, stale GPS | Server-side calculation/verification of `order.total`; webhook `data.amount` checked against `orders.total` inside `FOR UPDATE` TX; monotonic `last_ping_at` / `seq` guard on rider locations. |
| **Repudiation** | Order transitions, dispatch offers, webhooks | Append-only `tracking_events`, `dispatch_attempts`, `rider_assignments`, and `payment_webhook_events` tables with UTC `TIMESTAMPTZ` and `request_id` structured logging. |
| **Information Disclosure / IDOR** | `GET /api/orders/:id`, `GET /api/orders/:id/track`, `POST /api/support/ask`, `GET /api/riders/:id/offers` | Every endpoint checks `actor.actor_id` against DB ownership (`customer_id`, `restaurant_id`, `rider_id`) unless `role === 'admin'`. Secrets redacted in Pino logs and omitted from error envelopes. |
| **Denial of Service** | 5s location floods, dispatch loops, huge payloads | Redis-backed rate limiting (`429`), 1 MB `bodyLimit`, `DISPATCH_MAX_ATTEMPTS` cap, bounded SSE heartbeat/cleanup on socket close, and sampled `rider_locations` writes. |
| **Elevation of Privilege** | `POST /api/eval/actors`, state transitions, AI tools | `ENABLE_EVAL_ENDPOINTS` defaults to `false` (returns `404` in production); RBAC guards on every route; AI tools read-only and scoped to backend-verified `order_id`. |
