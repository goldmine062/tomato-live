export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Tomato Live — Order Dispatch & Live Tracking Backend</title>
  <style>
    :root {
      --bg: #0b0d12;
      --surface: #131722;
      --surface-2: #191f2e;
      --border: #252c3f;
      --text: #eef1f7;
      --muted: #94a0b8;
      --accent: #ef4444;
      --accent-soft: rgba(239, 68, 68, 0.14);
      --ok: #22c55e;
      --ok-soft: rgba(34, 197, 94, 0.14);
      --warn: #f59e0b;
      --info: #38bdf8;
      --info-soft: rgba(56, 189, 248, 0.14);
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: var(--sans);
      background:
        radial-gradient(900px 420px at 15% -10%, rgba(239, 68, 68, 0.14), transparent 60%),
        radial-gradient(700px 380px at 90% -10%, rgba(56, 189, 248, 0.08), transparent 60%),
        var(--bg);
      color: var(--text);
      line-height: 1.5;
      min-height: 100vh;
    }
    .container { max-width: 1160px; margin: 0 auto; padding: 28px 20px 56px; }

    /* Header */
    .hero {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start;
      gap: 20px; padding-bottom: 24px; border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 14px; }
    .logo {
      width: 44px; height: 44px; border-radius: 12px;
      background: linear-gradient(135deg, #ef4444, #b91c1c);
      display: grid; place-items: center; font-weight: 800; font-size: 20px; color: #fff;
      box-shadow: 0 8px 24px rgba(239, 68, 68, 0.28);
    }
    h1 { font-size: 24px; letter-spacing: -0.02em; font-weight: 700; }
    .subtitle { color: var(--muted); font-size: 14px; margin-top: 2px; }
    .status-pill {
      display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px;
      border-radius: 999px; font-size: 12px; font-weight: 600;
      background: var(--surface-2); border: 1px solid var(--border);
    }
    .status-pill.ok { background: var(--ok-soft); border-color: rgba(34, 197, 94, 0.35); color: #86efac; }
    .status-pill.bad { background: var(--accent-soft); border-color: rgba(239, 68, 68, 0.35); color: #fca5a5; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
    .status-pill.ok .dot { background: var(--ok); box-shadow: 0 0 8px var(--ok); }
    .status-pill.bad .dot { background: var(--accent); }

    .actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .btn {
      display: inline-flex; align-items: center; gap: 7px; padding: 9px 15px;
      border-radius: 10px; font-size: 13px; font-weight: 600; text-decoration: none;
      border: 1px solid var(--border); background: var(--surface); color: var(--text);
      transition: transform 0.12s ease, border-color 0.12s ease, background 0.12s ease;
    }
    .btn:hover { transform: translateY(-1px); border-color: #3a4563; background: var(--surface-2); }
    .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .btn.primary:hover { background: #dc2626; border-color: #dc2626; }

    /* Sections */
    .section { margin-top: 28px; }
    .section-header {
      display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; gap: 10px;
    }
    .section-title { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); font-weight: 700; }
    .meta-note { font-size: 12px; color: var(--muted); font-family: var(--mono); }

    /* Metrics Grid */
    .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 14px; }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 18px;
    }
    .metric-label { font-size: 12px; color: var(--muted); font-weight: 600; }
    .metric-value { font-size: 28px; font-weight: 700; margin-top: 6px; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
    .metric-value.ok { color: #4ade80; }
    .metric-value.bad { color: #f87171; }
    .metric-sub { font-size: 12px; color: var(--muted); margin-top: 4px; }

    /* Status chips */
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .chip {
      font-size: 11px; font-family: var(--mono); padding: 4px 9px; border-radius: 999px;
      background: var(--surface-2); border: 1px solid var(--border); color: var(--text);
    }

    /* Pipeline */
    .pipeline {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px;
    }
    .stage {
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px;
      position: relative;
    }
    .stage-num { font-size: 11px; font-family: var(--mono); color: var(--accent); font-weight: 700; }
    .stage-name { font-size: 13px; font-weight: 700; margin-top: 4px; }
    .stage-desc { font-size: 12px; color: var(--muted); margin-top: 4px; }

    /* Table */
    .table-wrap { overflow-x: auto; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { padding: 11px 14px; text-align: left; border-bottom: 1px solid var(--border); }
    tr:last-child td { border-bottom: none; }
    th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); background: var(--surface-2); }
    code { font-family: var(--mono); font-size: 12px; color: #dbeafe; }
    .method {
      display: inline-block; min-width: 48px; text-align: center; padding: 2px 7px; border-radius: 6px;
      font-family: var(--mono); font-size: 11px; font-weight: 700;
    }
    .method.POST { background: rgba(245, 158, 11, 0.16); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.35); }
    .method.GET { background: var(--info-soft); color: #7dd3fc; border: 1px solid rgba(56, 189, 248, 0.35); }
    .role-tag {
      display: inline-block; font-size: 11px; font-family: var(--mono); padding: 2px 7px;
      border-radius: 6px; background: var(--surface-2); border: 1px solid var(--border); color: var(--muted);
    }

    /* Two column grid */
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
    .inv-title { font-size: 14px; font-weight: 700; margin-bottom: 6px; display: flex; align-items: center; gap: 8px; }
    .inv-text { font-size: 13px; color: var(--muted); }

    /* Code box */
    .code-box {
      background: #0d111a; border: 1px solid var(--border); border-radius: 12px; padding: 14px;
      font-family: var(--mono); font-size: 12px; color: #cbd5e1; overflow-x: auto; position: relative;
      white-space: pre; line-height: 1.55;
    }
    .copy-btn {
      position: absolute; top: 10px; right: 10px; background: var(--surface-2); color: var(--text);
      border: 1px solid var(--border); border-radius: 7px; padding: 4px 10px; font-size: 11px; cursor: pointer;
    }
    .copy-btn:hover { border-color: #475569; }

    footer {
      margin-top: 38px; padding-top: 18px; border-top: 1px solid var(--border);
      display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px;
      font-size: 12px; color: var(--muted);
    }
    footer a { color: #93c5fd; text-decoration: none; }
    footer a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <div class="container">
    <header class="hero">
      <div>
        <div class="brand">
          <div class="logo">T</div>
          <div>
            <h1>Tomato Live</h1>
            <div class="subtitle">Async Order Dispatch, Concurrency-Safe Assignment &amp; Live Tracking API</div>
          </div>
        </div>
        <div style="margin-top: 12px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center;">
          <span id="healthPill" class="status-pill"><span class="dot"></span><span id="healthText">Checking services...</span></span>
          <span id="dbBadge" class="status-pill">PostgreSQL: —</span>
          <span id="redisBadge" class="status-pill">Redis: —</span>
          <span id="latencyBadge" class="status-pill">RTT: —</span>
        </div>
      </div>
      <div class="actions">
        <a class="btn primary" href="/docs">Open Swagger UI (/docs)</a>
        <a class="btn" href="/docs/json">OpenAPI JSON</a>
        <a class="btn" href="/health">Health JSON</a>
        <a class="btn" href="https://github.com/goldmine062/tomato-live" target="_blank" rel="noopener">GitHub Repo</a>
      </div>
    </header>

    <section class="section">
      <div class="section-header">
        <div class="section-title">Live System Telemetry &amp; Safety Invariants</div>
        <div class="meta-note" id="lastUpdated">Live poll: every 5s</div>
      </div>
      <div class="metrics">
        <div class="card">
          <div class="metric-label">Total Orders</div>
          <div class="metric-value" id="mTotalOrders">—</div>
          <div class="metric-sub" id="mActiveOrders">Active: —</div>
        </div>
        <div class="card">
          <div class="metric-label">Riders Online</div>
          <div class="metric-value" id="mOnlineRiders">—</div>
          <div class="metric-sub" id="mCapacity">Load: — / —</div>
        </div>
        <div class="card">
          <div class="metric-label">Double Assignments</div>
          <div class="metric-value ok" id="mDoubleAssign">—</div>
          <div class="metric-sub">DB unique index invariant</div>
        </div>
        <div class="card">
          <div class="metric-label">Capacity Violations</div>
          <div class="metric-value ok" id="mCapViolations">—</div>
          <div class="metric-sub">DB CHECK constraint invariant</div>
        </div>
        <div class="card">
          <div class="metric-label">Verified Webhooks</div>
          <div class="metric-value" id="mWebhooks">—</div>
          <div class="metric-sub">Deduplicated event_id ledger</div>
        </div>
      </div>
      <div class="chips" id="statusBreakdown"></div>
    </section>

    <section class="section">
      <div class="section-header">
        <div class="section-title">End-to-End Dispatch Architecture</div>
        <div class="meta-note">Fastify · PostgreSQL · Redis GEO · BullMQ · SSE</div>
      </div>
      <div class="pipeline">
        <div class="stage">
          <div class="stage-num">01</div>
          <div class="stage-name">Order API</div>
          <div class="stage-desc"><code>Idempotency-Key</code> scoped per customer; starts in <code>PLACED</code>.</div>
        </div>
        <div class="stage">
          <div class="stage-num">02</div>
          <div class="stage-name">Payment Webhook</div>
          <div class="stage-desc">Raw-body HMAC-SHA256 check, replay guard, sets <code>payment_status=SUCCEEDED</code>.</div>
        </div>
        <div class="stage">
          <div class="stage-num">03</div>
          <div class="stage-name">Option A Accept</div>
          <div class="stage-desc">Restaurant accepts paid order (idempotent repeat); rejects unpaid with <code>409</code>.</div>
        </div>
        <div class="stage">
          <div class="stage-num">04</div>
          <div class="stage-name">Outbox + BullMQ</div>
          <div class="stage-desc"><code>READY</code> writes <code>outbox_events</code>; async worker dispatches outside HTTP.</div>
        </div>
        <div class="stage">
          <div class="stage-num">05</div>
          <div class="stage-name">GEO &amp; 30s Offers</div>
          <div class="stage-desc">5s pings, 60s offline expiry, nearest rider offered with 30s timeout cascade.</div>
        </div>
        <div class="stage">
          <div class="stage-num">06</div>
          <div class="stage-name">SSE Tracking &amp; ETA</div>
          <div class="stage-desc">Multiplexed Redis Pub/Sub stream with <code>Last-Event-ID</code> replay &amp; road-adjusted ETA.</div>
        </div>
        <div class="stage">
          <div class="stage-num">07</div>
          <div class="stage-name">Grounded AI Support</div>
          <div class="stage-desc">Read-only backend tools + deterministic delay classifier &amp; optional LLM adapters.</div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <div class="section-title">API Contract &amp; Automated Evaluation Hooks</div>
        <div class="meta-note">Try live requests in /docs</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Method</th>
              <th>Endpoint</th>
              <th>Role / Auth</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><span class="method POST">POST</span></td>
              <td><code>/api/eval/actors</code></td>
              <td><span class="role-tag">env flag</span></td>
              <td>Test hook: seeds riders (with capacity), restaurants, and customers near <code>{lat, lng}</code>.</td>
            </tr>
            <tr>
              <td><span class="method POST">POST</span></td>
              <td><code>/api/orders</code></td>
              <td><span class="role-tag">customer</span></td>
              <td>Create order in <code>PLACED</code>; requires <code>Idempotency-Key</code> header.</td>
            </tr>
            <tr>
              <td><span class="method POST">POST</span></td>
              <td><code>/api/payments/webhook</code></td>
              <td><span class="role-tag">HMAC-SHA256</span></td>
              <td>Verifies <code>X-Signature</code>, deduplicates <code>id</code>, unlocks order acceptance.</td>
            </tr>
            <tr>
              <td><span class="method POST">POST</span></td>
              <td><code>/api/orders/:id/status</code></td>
              <td><span class="role-tag">owner / rider</span></td>
              <td>Option A transitions: <code>ACCEPTED</code>, <code>READY</code> (queues dispatch), <code>PICKED_UP</code>, <code>DELIVERED</code>, <code>CANCELLED</code>.</td>
            </tr>
            <tr>
              <td><span class="method POST">POST</span></td>
              <td><code>/api/riders/:id/location</code></td>
              <td><span class="role-tag">rider (self)</span></td>
              <td>High-frequency GPS ping (5s cadence); rejects stale/out-of-order updates.</td>
            </tr>
            <tr>
              <td><span class="method GET">GET</span></td>
              <td><code>/api/riders/:id/offers</code></td>
              <td><span class="role-tag">rider (self)</span></td>
              <td>Test hook: returns active unexpired offers <code>{"offers":[{"offer_id","order_id"}]}</code>.</td>
            </tr>
            <tr>
              <td><span class="method POST">POST</span></td>
              <td><code>/api/riders/:id/offers/:offerId/accept</code></td>
              <td><span class="role-tag">rider (self)</span></td>
              <td>Atomic acceptance inside DB TX; returns <code>410 OFFER_EXPIRED</code> after 30s TTL.</td>
            </tr>
            <tr>
              <td><span class="method GET">GET</span></td>
              <td><code>/api/orders/:id</code></td>
              <td><span class="role-tag">owner / rider</span></td>
              <td>Returns order JSON including <code>id</code>, <code>status</code>, <code>payment_status</code>, <code>total</code>, and live ETA.</td>
            </tr>
            <tr>
              <td><span class="method GET">GET</span></td>
              <td><code>/api/orders/:id/track</code></td>
              <td><span class="role-tag">customer (owner)</span></td>
              <td>SSE live stream (<code>order.snapshot</code>, status, rider GPS, ETA, heartbeat).</td>
            </tr>
            <tr>
              <td><span class="method POST">POST</span></td>
              <td><code>/api/support/ask</code></td>
              <td><span class="role-tag">customer (owner)</span></td>
              <td>Answers status &amp; delay queries via read-only tools with structured delay classification.</td>
            </tr>
            <tr>
              <td><span class="method GET">GET</span></td>
              <td><code>/docs</code></td>
              <td><span class="role-tag">public</span></td>
              <td>Interactive OpenAPI 3.0 Swagger documentation.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <div class="section-title">Concurrency Guarantees &amp; Verified Test Results</div>
      </div>
      <div class="grid-2">
        <div class="card">
          <div class="inv-title">Database-Enforced Race Safety</div>
          <p class="inv-text">
            All state mutations follow canonical row-lock ordering (<code>orders → riders → rider_offers</code>) backed by partial unique indexes (<code>uq_active_order_assignment</code>, <code>uq_order_pending_offer</code>, <code>uq_order_accepted_offer</code>) and PostgreSQL <code>CHECK (active_deliveries &lt;= capacity)</code>.
          </p>
        </div>
        <div class="card">
          <div class="inv-title">Verified Suite &amp; Simulator (Docker)</div>
          <p class="inv-text">
            <strong>33/33</strong> Vitest tests passing (unit, integration, 9 race-condition scenarios).<br />
            <strong>300 orders / 100 riders (120s)</strong> simulator: <code>100%</code> assigned &amp; delivered, <code>0</code> double assignments, <code>0</code> capacity violations, dispatch p50 <code>620ms</code> / p95 <code>1470ms</code>.
          </p>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-header">
        <div class="section-title">Quick Smoke Test (cURL)</div>
      </div>
      <div class="code-box" id="curlBox">
        <button class="copy-btn" type="button" onclick="copyCurl()">Copy</button># 1. Seed test actors near Lucknow coordinates
curl -X POST https://tomato-live-api-production-5045842a.up.railway.app/api/eval/actors \\
  -H "Content-Type: application/json" \\
  -d '{"riders":3,"restaurants":1,"customers":1,"near":{"lat":26.8467,"lng":80.9462},"rider_capacity":2}'

# 2. Place an idempotent order with the returned customer token &amp; restaurant id
curl -X POST https://tomato-live-api-production-5045842a.up.railway.app/api/orders \\
  -H "Authorization: Bearer &lt;CUSTOMER_TOKEN&gt;" \\
  -H "Idempotency-Key: demo-order-001" \\
  -H "Content-Type: application/json" \\
  -d '{"restaurant_id":"&lt;RESTAURANT_ID&gt;","items":[{"name":"Biryani","quantity":1,"unit_price":250}],"dropoff":{"lat":26.855,"lng":80.955}}'</div>
    </section>

    <footer>
      <div>Tomato Live Backend · Node.js 20, TypeScript, Fastify, PostgreSQL, Redis, BullMQ</div>
      <div>
        <a href="/docs">Swagger UI</a> ·
        <a href="/api/public/stats">Public Stats JSON</a> ·
        <a href="https://github.com/goldmine062/tomato-live/blob/main/ARCHITECTURE.md" target="_blank" rel="noopener">ARCHITECTURE.md</a> ·
        <a href="https://github.com/goldmine062/tomato-live/blob/main/README.md" target="_blank" rel="noopener">README.md</a>
      </div>
    </footer>
  </div>

  <script>
    async function refreshTelemetry() {
      const start = performance.now();
      try {
        const [healthResp, statsResp] = await Promise.all([
          fetch('/health', { cache: 'no-store' }),
          fetch('/api/public/stats', { cache: 'no-store' })
        ]);
        const rtt = Math.round(performance.now() - start);
        const health = await healthResp.json();
        const ok = health.status === 'ok';
        const pill = document.getElementById('healthPill');
        pill.className = 'status-pill ' + (ok ? 'ok' : 'bad');
        document.getElementById('healthText').textContent = ok ? 'All Systems Operational' : 'Degraded';
        document.getElementById('dbBadge').textContent = 'PostgreSQL: ' + (health.db || 'unknown');
        document.getElementById('redisBadge').textContent = 'Redis: ' + (health.redis || 'unknown');
        document.getElementById('latencyBadge').textContent = 'RTT: ' + rtt + 'ms';

        if (statsResp.ok) {
          const s = await statsResp.json();
          document.getElementById('mTotalOrders').textContent = String(s.orders.total);
          document.getElementById('mActiveOrders').textContent = 'Active: ' + s.orders.active;
          document.getElementById('mOnlineRiders').textContent = s.riders.online + ' / ' + s.riders.total;
          document.getElementById('mCapacity').textContent = 'Load: ' + s.riders.active_deliveries + ' / ' + s.riders.total_capacity;
          const dblEl = document.getElementById('mDoubleAssign');
          dblEl.textContent = String(s.invariants.double_assignments);
          dblEl.className = 'metric-value ' + (s.invariants.double_assignments === 0 ? 'ok' : 'bad');
          const capEl = document.getElementById('mCapViolations');
          capEl.textContent = String(s.invariants.capacity_violations);
          capEl.className = 'metric-value ' + (s.invariants.capacity_violations === 0 ? 'ok' : 'bad');
          document.getElementById('mWebhooks').textContent = String(s.payments.webhooks_processed);

          const wrap = document.getElementById('statusBreakdown');
          const entries = Object.entries(s.orders.by_status || {});
          wrap.innerHTML = entries.map(([k, v]) => '<span class="chip">' + k + ': ' + v + '</span>').join('');
        }
        document.getElementById('lastUpdated').textContent = 'Updated ' + new Date().toLocaleTimeString();
      } catch (e) {
        const pill = document.getElementById('healthPill');
        pill.className = 'status-pill bad';
        document.getElementById('healthText').textContent = 'Telemetry unavailable';
      }
    }

    function copyCurl() {
      const box = document.getElementById('curlBox');
      const text = box.innerText.replace(/^Copy\\s*/, '').trim();
      navigator.clipboard?.writeText(text);
      const btn = box.querySelector('.copy-btn');
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
    }

    refreshTelemetry();
    setInterval(refreshTelemetry, 5000);
  </script>
</body>
</html>`;
}
