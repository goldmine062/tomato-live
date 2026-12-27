export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Tomato — Fresh Food, Delivered Live</title>
  <style>
    :root {
      --bg: #f6f7f9;
      --card: #ffffff;
      --ink: #181a1f;
      --muted: #646c7a;
      --line: #e6e9ef;
      --brand: #e23744;
      --brand-dark: #c52532;
      --brand-soft: #fff1f2;
      --green: #16a34a;
      --green-soft: #ecfdf3;
      --amber: #d97706;
      --amber-soft: #fffbeb;
      --blue: #2563eb;
      --blue-soft: #eff6ff;
      --radius: 16px;
      --shadow: 0 2px 10px rgba(17, 24, 39, 0.05);
      --shadow-lg: 0 12px 32px rgba(17, 24, 39, 0.1);
      --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: var(--font); background: var(--bg); color: var(--ink); line-height: 1.45; min-height: 100vh; }

    /* Top Nav */
    .topbar {
      position: sticky; top: 0; z-index: 50;
      background: rgba(255, 255, 255, 0.94); backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--line);
    }
    .topbar-inner {
      max-width: 1200px; margin: 0 auto; padding: 12px 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
    }
    .brand-group { display: flex; align-items: center; gap: 16px; }
    .brand { display: flex; align-items: center; gap: 9px; text-decoration: none; color: var(--ink); }
    .brand-mark {
      width: 34px; height: 34px; border-radius: 10px; background: var(--brand);
      color: #fff; font-weight: 900; font-size: 18px; display: grid; place-items: center;
      box-shadow: 0 4px 12px rgba(226, 55, 68, 0.3);
    }
    .brand-name { font-size: 20px; font-weight: 800; letter-spacing: -0.03em; color: var(--brand); }
    .loc-pill {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
      background: var(--bg); border: 1px solid var(--line); border-radius: 999px;
      font-size: 12.5px; font-weight: 600; color: var(--ink);
    }
    .loc-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--green); }

    .nav-tabs {
      display: flex; gap: 4px; background: var(--bg); padding: 4px;
      border-radius: 12px; border: 1px solid var(--line);
    }
    .tab-btn {
      border: none; background: transparent; padding: 7px 14px; border-radius: 9px;
      font-size: 13px; font-weight: 600; color: var(--muted); cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; transition: all 0.15s ease;
    }
    .tab-btn:hover { color: var(--ink); }
    .tab-btn.active { background: var(--card); color: var(--ink); box-shadow: 0 1px 4px rgba(0,0,0,0.08); }
    .tab-badge {
      background: var(--brand); color: #fff; font-size: 10px; font-weight: 700;
      padding: 1px 6px; border-radius: 999px; min-width: 18px; text-align: center;
    }

    .nav-right { display: flex; align-items: center; gap: 10px; }
    .docs-link {
      font-size: 12.5px; font-weight: 600; color: var(--muted); text-decoration: none;
      padding: 6px 10px; border-radius: 8px;
    }
    .docs-link:hover { background: var(--bg); color: var(--ink); }

    /* Main Container */
    .container { max-width: 1200px; margin: 0 auto; padding: 24px 20px 64px; }
    .view { display: none; }
    .view.active { display: block; animation: fadeIn 0.18s ease; }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }

    /* Hero Banner */
    .hero-banner {
      background: linear-gradient(120deg, #1f1215 0%, #3d121a 52%, #b91c2b 100%);
      color: #fff; border-radius: 22px; padding: 28px 32px;
      display: flex; align-items: center; justify-content: space-between; gap: 24px; flex-wrap: wrap;
      box-shadow: var(--shadow-lg); margin-bottom: 24px;
    }
    .hero-banner h1 { font-size: 28px; font-weight: 800; letter-spacing: -0.025em; margin-bottom: 6px; }
    .hero-banner p { font-size: 14.5px; color: rgba(255,255,255,0.86); max-width: 520px; }
    .hero-tags { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
    .hero-tag {
      background: rgba(255,255,255,0.14); backdrop-filter: blur(6px);
      padding: 5px 11px; border-radius: 999px; font-size: 12px; font-weight: 600;
    }
    .hero-cta-card {
      background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.22);
      border-radius: 16px; padding: 16px 20px; min-width: 220px; text-align: center;
    }
    .hero-cta-card .big { font-size: 24px; font-weight: 800; }
    .hero-cta-card .small { font-size: 12px; color: rgba(255,255,255,0.8); margin-top: 2px; }

    /* Layout Grids */
    .order-layout { display: grid; grid-template-columns: 1fr 350px; gap: 22px; align-items: start; }
    @media (max-width: 920px) { .order-layout { grid-template-columns: 1fr; } }
    .track-layout { display: grid; grid-template-columns: 1.4fr 1fr; gap: 22px; align-items: start; }
    @media (max-width: 920px) { .track-layout { grid-template-columns: 1fr; } }

    .section-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 14px; }
    .section-head h2 { font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }
    .section-head span { font-size: 13px; color: var(--muted); }

    /* Menu Cards */
    .menu-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 16px; }
    .dish-card {
      background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
      overflow: hidden; box-shadow: var(--shadow); display: flex; flex-direction: column;
      transition: transform 0.14s ease, box-shadow 0.14s ease;
    }
    .dish-card:hover { transform: translateY(-2px); box-shadow: 0 8px 22px rgba(17,24,39,0.08); }
    .dish-art {
      height: 118px; display: flex; align-items: flex-end; justify-content: space-between;
      padding: 12px 14px; position: relative;
    }
    .dish-badge {
      background: rgba(255,255,255,0.95); color: var(--ink); font-size: 11px; font-weight: 700;
      padding: 3px 8px; border-radius: 999px; box-shadow: 0 2px 6px rgba(0,0,0,0.08);
    }
    .dish-emoji { font-size: 46px; filter: drop-shadow(0 6px 12px rgba(0,0,0,0.18)); }
    .dish-body { padding: 14px; flex: 1; display: flex; flex-direction: column; justify-content: space-between; }
    .dish-title { font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
    .veg-dot {
      width: 11px; height: 11px; border: 1.5px solid var(--green); border-radius: 2px;
      display: inline-grid; place-items: center; flex-shrink: 0;
    }
    .veg-dot::after { content: ""; width: 5px; height: 5px; border-radius: 50%; background: var(--green); }
    .nonveg-dot {
      width: 11px; height: 11px; border: 1.5px solid #b91c1c; border-radius: 2px;
      display: inline-grid; place-items: center; flex-shrink: 0;
    }
    .nonveg-dot::after { content: ""; width: 5px; height: 5px; border-radius: 50%; background: #b91c1c; }
    .dish-desc { font-size: 12.5px; color: var(--muted); margin: 4px 0 12px; }
    .dish-foot { display: flex; align-items: center; justify-content: space-between; }
    .price { font-size: 15.5px; font-weight: 800; }

    /* Buttons */
    .btn {
      border: 1px solid var(--line); background: var(--card); color: var(--ink);
      padding: 8px 14px; border-radius: 10px; font-size: 13px; font-weight: 700;
      cursor: pointer; transition: all 0.14s ease; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    }
    .btn:hover:not(:disabled) { background: var(--bg); }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-primary { background: var(--brand); border-color: var(--brand); color: #fff; }
    .btn-primary:hover:not(:disabled) { background: var(--brand-dark); border-color: var(--brand-dark); }
    .btn-add { background: var(--brand-soft); border-color: #fecdd3; color: var(--brand); padding: 6px 16px; }
    .btn-add:hover:not(:disabled) { background: var(--brand); border-color: var(--brand); color: #fff; }
    .btn-green { background: var(--green); border-color: var(--green); color: #fff; }
    .btn-green:hover:not(:disabled) { background: #15803d; }
    .btn-full { width: 100%; padding: 12px 16px; font-size: 14px; }

    .qty-ctrl {
      display: inline-flex; align-items: center; gap: 8px;
      background: var(--brand); color: #fff; border-radius: 10px; padding: 3px 6px; font-weight: 700; font-size: 13px;
    }
    .qty-ctrl button {
      border: none; background: transparent; color: #fff; font-size: 16px; font-weight: 700;
      width: 22px; height: 22px; cursor: pointer; border-radius: 6px;
    }
    .qty-ctrl button:hover { background: rgba(255,255,255,0.2); }

    /* Cards & Cart */
    .panel {
      background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
      padding: 18px; box-shadow: var(--shadow);
    }
    .cart-sticky { position: sticky; top: 82px; }
    .cart-empty { text-align: center; padding: 28px 10px; color: var(--muted); font-size: 13.5px; }
    .cart-empty .icon { font-size: 38px; margin-bottom: 8px; }
    .cart-item {
      display: flex; justify-content: space-between; align-items: center; gap: 10px;
      padding: 10px 0; border-bottom: 1px dashed var(--line); font-size: 13.5px;
    }
    .cart-item:last-child { border-bottom: none; }
    .cart-totals { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 13.5px; }
    .cart-row { display: flex; justify-content: space-between; margin-bottom: 6px; color: var(--muted); }
    .cart-row.grand { color: var(--ink); font-weight: 800; font-size: 16px; margin-top: 8px; }
    .address-box {
      background: var(--bg); border: 1px solid var(--line); border-radius: 12px;
      padding: 10px 12px; margin: 12px 0;
    }
    .address-box label { display: block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin-bottom: 4px; }
    .address-box input {
      width: 100%; border: none; background: transparent; font-size: 13.5px; color: var(--ink);
      font-weight: 600; outline: none;
    }

    /* Live Map */
    .map-card { padding: 0; overflow: hidden; }
    .map-header {
      padding: 14px 18px; border-bottom: 1px solid var(--line);
      display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;
    }
    .eta-pill {
      background: var(--green-soft); color: var(--green); border: 1px solid #bbf7d0;
      padding: 5px 12px; border-radius: 999px; font-size: 13px; font-weight: 800;
    }
    .map-stage { background: #eef2f6; position: relative; height: 320px; width: 100%; }
    .map-stage svg { width: 100%; height: 100%; display: block; }
    .map-caption {
      position: absolute; bottom: 12px; left: 12px;
      background: rgba(255,255,255,0.94); border: 1px solid var(--line); border-radius: 10px;
      padding: 7px 12px; font-size: 12px; font-weight: 600; box-shadow: var(--shadow);
    }

    /* Status Stepper */
    .stepper { padding: 18px; display: flex; flex-direction: column; gap: 12px; }
    .step { display: flex; align-items: flex-start; gap: 12px; }
    .step-circle {
      width: 24px; height: 24px; border-radius: 50%; flex-shrink: 0; margin-top: 1px;
      border: 2px solid var(--line); background: #fff; color: var(--muted);
      font-size: 11px; font-weight: 800; display: grid; place-items: center;
    }
    .step.done .step-circle { background: var(--green); border-color: var(--green); color: #fff; }
    .step.current .step-circle { background: var(--brand); border-color: var(--brand); color: #fff; box-shadow: 0 0 0 4px var(--brand-soft); }
    .step-title { font-size: 13.5px; font-weight: 700; color: var(--muted); }
    .step.done .step-title, .step.current .step-title { color: var(--ink); }
    .step-sub { font-size: 12px; color: var(--muted); }

    /* Support Chat */
    .chat-box { display: flex; flex-direction: column; gap: 10px; }
    .chat-log {
      background: var(--bg); border: 1px solid var(--line); border-radius: 12px;
      padding: 12px; min-height: 150px; max-height: 240px; overflow-y: auto;
      display: flex; flex-direction: column; gap: 8px; font-size: 13px;
    }
    .msg { padding: 8px 12px; border-radius: 12px; max-width: 90%; }
    .msg.user { align-self: flex-end; background: var(--brand); color: #fff; border-bottom-right-radius: 4px; }
    .msg.bot { align-self: flex-start; background: #fff; border: 1px solid var(--line); color: var(--ink); border-bottom-left-radius: 4px; }
    .chat-input { display: flex; gap: 8px; }
    .chat-input input {
      flex: 1; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--line);
      font-size: 13px; outline: none; background: #fff;
    }
    .chat-input input:focus { border-color: var(--brand); }
    .quick-asks { display: flex; flex-wrap: wrap; gap: 6px; }
    .quick-chip {
      font-size: 11.5px; font-weight: 600; background: var(--bg); border: 1px solid var(--line);
      padding: 4px 10px; border-radius: 999px; cursor: pointer; color: var(--muted);
    }
    .quick-chip:hover { color: var(--ink); border-color: #cbd5e1; }

    /* Status Pill Badges */
    .pill {
      display: inline-block; font-size: 11px; font-weight: 700; padding: 3px 9px;
      border-radius: 999px; text-transform: uppercase; letter-spacing: 0.03em;
    }
    .pill-PLACED { background: var(--amber-soft); color: var(--amber); }
    .pill-PAID { background: var(--green-soft); color: var(--green); }
    .pill-ACCEPTED { background: var(--blue-soft); color: var(--blue); }
    .pill-READY { background: #f3e8ff; color: #7e22ce; }
    .pill-PICKED_UP { background: var(--brand-soft); color: var(--brand); }
    .pill-DELIVERED { background: var(--green-soft); color: var(--green); }
    .pill-CANCELLED { background: #f1f5f9; color: #64748b; }

    /* Kitchen & Rider Cards */
    .ops-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
    .ops-card {
      background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
      padding: 16px; box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 12px;
    }
    .ops-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
    .ops-id { font-size: 12px; color: var(--muted); font-family: ui-monospace, monospace; }
    .ops-items { font-size: 13px; color: var(--ink); }
    .ops-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .timer-bar { height: 6px; border-radius: 999px; background: var(--line); overflow: hidden; }
    .timer-fill { height: 100%; background: var(--brand); transition: width 0.5s linear; }

    .rider-header {
      background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
      padding: 16px 20px; display: flex; justify-content: space-between; align-items: center;
      flex-wrap: wrap; gap: 12px; margin-bottom: 18px; box-shadow: var(--shadow);
    }
    .rider-profile { display: flex; align-items: center; gap: 12px; }
    .avatar {
      width: 44px; height: 44px; border-radius: 50%; background: var(--brand-soft);
      color: var(--brand); font-size: 20px; display: grid; place-items: center; font-weight: 800;
    }

    /* Toast */
    .toast {
      position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%) translateY(20px);
      background: #181a1f; color: #fff; padding: 10px 18px; border-radius: 999px;
      font-size: 13px; font-weight: 600; opacity: 0; pointer-events: none;
      transition: all 0.2s ease; z-index: 100; box-shadow: var(--shadow-lg);
    }
    .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

    footer {
      border-top: 1px solid var(--line); padding: 20px; text-align: center;
      font-size: 12.5px; color: var(--muted); background: #fff;
    }
    footer a { color: var(--muted); text-decoration: none; margin: 0 8px; font-weight: 600; }
    footer a:hover { color: var(--brand); }
  </style>
</head>
<body>
  <nav class="topbar">
    <div class="topbar-inner">
      <div class="brand-group">
        <a href="/" class="brand" onclick="switchTab('order'); return false;">
          <div class="brand-mark">t</div>
          <span class="brand-name">tomato</span>
        </a>
        <div class="loc-pill"><span class="loc-dot"></span> Hazratganj, Lucknow</div>
      </div>

      <div class="nav-tabs" role="tablist">
        <button class="tab-btn active" data-tab="order" onclick="switchTab('order')">Order Food</button>
        <button class="tab-btn" data-tab="track" onclick="switchTab('track')">Live Tracking <span class="tab-badge" id="trackBadge" style="display:none">1</span></button>
        <button class="tab-btn" data-tab="kitchen" onclick="switchTab('kitchen')">Kitchen <span class="tab-badge" id="kitchenBadge" style="display:none">0</span></button>
        <button class="tab-btn" data-tab="rider" onclick="switchTab('rider')">Rider App <span class="tab-badge" id="riderBadge" style="display:none">0</span></button>
      </div>

      <div class="nav-right">
        <a class="docs-link" href="/docs" target="_blank" rel="noopener">API Docs</a>
      </div>
    </div>
  </nav>

  <main class="container">
    <!-- ORDER FOOD VIEW -->
    <section id="view-order" class="view active">
      <div class="hero-banner">
        <div>
          <h1>Cravings delivered in minutes</h1>
          <p>Order fresh meals from Hazratganj favorites, pay securely, and watch your delivery partner move live on the map from kitchen to doorstep.</p>
          <div class="hero-tags">
            <span class="hero-tag">Live GPS Tracking</span>
            <span class="hero-tag">Instant Kitchen Updates</span>
            <span class="hero-tag">24×7 Order Support</span>
          </div>
        </div>
        <div class="hero-cta-card">
          <div class="big">18–25 min</div>
          <div class="small">Avg delivery in Hazratganj</div>
        </div>
      </div>

      <div class="order-layout">
        <div>
          <div class="section-head">
            <h2>Royal Lucknow Kitchen</h2>
            <span>★ 4.6 · North Indian, Biryani, Desserts · 1.2 km</span>
          </div>
          <div class="menu-grid" id="menuGrid"></div>
        </div>

        <aside class="panel cart-sticky">
          <div class="section-head" style="margin-bottom:8px;">
            <h2>Your Order</h2>
            <span id="cartCountLabel">0 items</span>
          </div>
          <div id="cartItems"></div>
          <div class="address-box">
            <label for="dropoffAddr">Delivery Address</label>
            <input id="dropoffAddr" type="text" value="14 MG Marg, Hazratganj, Lucknow" />
          </div>
          <div class="cart-totals">
            <div class="cart-row"><span>Item Total</span><span id="subTotal">₹0</span></div>
            <div class="cart-row"><span>Delivery Fee</span><span style="color:var(--green);font-weight:700;">FREE</span></div>
            <div class="cart-row grand"><span>To Pay</span><span id="grandTotal">₹0</span></div>
          </div>
          <button id="placeOrderBtn" class="btn btn-primary btn-full" style="margin-top:14px;" onclick="placeAndPayOrder()" disabled>
            Place Order &amp; Pay Securely
          </button>
          <p style="font-size:11.5px;color:var(--muted);text-align:center;margin-top:9px;">
            Real end-to-end order lifecycle powered by Tomato Live API
          </p>
        </aside>
      </div>
    </section>

    <!-- LIVE TRACKING VIEW -->
    <section id="view-track" class="view">
      <div class="section-head">
        <h2>Live Order Tracking</h2>
        <span id="trackSubtitle">Follow your order in real time</span>
      </div>

      <div id="trackEmpty" class="panel" style="text-align:center;padding:48px 20px;">
        <div style="font-size:44px;margin-bottom:10px;">🛵</div>
        <h3 style="font-size:18px;font-weight:800;margin-bottom:6px;">No active order selected</h3>
        <p style="color:var(--muted);font-size:14px;margin-bottom:16px;">Place an order from the menu to watch live rider location, dynamic ETA, and kitchen updates.</p>
        <button class="btn btn-primary" onclick="switchTab('order')">Browse Menu</button>
      </div>

      <div id="trackContent" class="track-layout" style="display:none;">
        <div style="display:flex;flex-direction:column;gap:18px;">
          <div class="panel map-card">
            <div class="map-header">
              <div>
                <div style="font-size:15px;font-weight:800;" id="trackRestName">Royal Lucknow Kitchen</div>
                <div style="font-size:12px;color:var(--muted);" id="trackOrderId">Order #—</div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="pill pill-PLACED" id="trackStatusPill">PLACED</span>
                <span class="eta-pill" id="trackEtaPill">ETA calculating…</span>
              </div>
            </div>
            <div class="map-stage">
              <svg viewBox="0 0 600 320" id="deliveryMap" aria-label="Live delivery map">
                <rect width="600" height="320" fill="#eef2f6" />
                <path d="M0 70 H600 M0 160 H600 M0 250 H600 M110 0 V320 M240 0 V320 M380 0 V320 M500 0 V320" stroke="#dde3ec" stroke-width="14" />
                <path d="M0 70 H600 M0 160 H600 M0 250 H600 M110 0 V320 M240 0 V320 M380 0 V320 M500 0 V320" stroke="#f8fafc" stroke-width="8" />
                <rect x="130" y="90" width="90" height="50" rx="8" fill="#d9ead3" opacity="0.7" />
                <rect x="400" y="180" width="80" height="52" rx="8" fill="#d9ead3" opacity="0.7" />
                <line id="routeLine" x1="120" y1="210" x2="480" y2="100" stroke="#e23744" stroke-width="4" stroke-dasharray="8 8" opacity="0.65" />
                <!-- Restaurant Pin -->
                <g transform="translate(120,210)">
                  <circle r="18" fill="#fff" stroke="#e23744" stroke-width="3" />
                  <text text-anchor="middle" y="6" font-size="16">🍽️</text>
                  <text text-anchor="middle" y="34" font-size="11" font-weight="700" fill="#181a1f">Kitchen</text>
                </g>
                <!-- Customer Pin -->
                <g transform="translate(480,100)">
                  <circle r="18" fill="#fff" stroke="#16a34a" stroke-width="3" />
                  <text text-anchor="middle" y="6" font-size="16">🏠</text>
                  <text text-anchor="middle" y="34" font-size="11" font-weight="700" fill="#181a1f">Your Door</text>
                </g>
                <!-- Animated Rider Pin -->
                <g id="riderMarker" transform="translate(120,210)" style="transition: transform 0.9s ease-out;">
                  <circle r="22" fill="rgba(226,55,68,0.18)" />
                  <circle r="15" fill="#e23744" stroke="#fff" stroke-width="3" />
                  <text text-anchor="middle" y="5" font-size="14">🛵</text>
                </g>
              </svg>
              <div class="map-caption" id="mapCaption">Waiting for kitchen confirmation…</div>
            </div>
            <div style="padding:12px 18px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;border-top:1px solid var(--line);">
              <span style="font-size:13px;color:var(--muted);" id="nextHint">Next step: open <strong>Kitchen</strong> tab to accept &amp; mark food ready.</span>
              <div style="display:flex;gap:8px;">
                <button class="btn" onclick="switchTab('kitchen')">Open Kitchen</button>
                <button class="btn" onclick="switchTab('rider')">Open Rider App</button>
                <button class="btn" id="cancelOrderBtn" onclick="cancelActiveOrder()">Cancel Order</button>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="section-head" style="margin-bottom:8px;">
              <h2 style="font-size:16px;">Need help with your order?</h2>
              <span>Grounded Support Assistant</span>
            </div>
            <div class="chat-box">
              <div class="quick-asks">
                <button class="quick-chip" onclick="sendSupport('Where is my order?')">Where is my order?</button>
                <button class="quick-chip" onclick="sendSupport('Why is my order late?')">Why is it late?</button>
                <button class="quick-chip" onclick="sendSupport('What is my ETA right now?')">What is my ETA?</button>
              </div>
              <div class="chat-log" id="chatLog">
                <div class="msg bot">Hi! I can check your live order status, rider location, ETA, or any delay reason directly from the order timeline.</div>
              </div>
              <div class="chat-input">
                <input id="chatInput" type="text" placeholder="Ask about your order..." onkeydown="if(event.key==='Enter') sendSupport()" />
                <button class="btn btn-primary" onclick="sendSupport()">Ask</button>
              </div>
            </div>
          </div>
        </div>

        <div class="panel stepper" id="orderStepper"></div>
      </div>
    </section>

    <!-- KITCHEN VIEW -->
    <section id="view-kitchen" class="view">
      <div class="section-head">
        <h2>Royal Lucknow Kitchen — Incoming Orders</h2>
        <span>Accept paid orders &amp; mark food ready for rider pickup</span>
      </div>
      <div id="kitchenList" class="ops-list"></div>
    </section>

    <!-- RIDER APP VIEW -->
    <section id="view-rider" class="view">
      <div class="rider-header">
        <div class="rider-profile">
          <div class="avatar">🛵</div>
          <div>
            <div style="font-size:16px;font-weight:800;" id="riderName">Rider Partner</div>
            <div style="font-size:12.5px;color:var(--muted);" id="riderMeta">Online · Hazratganj Zone</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <span class="pill pill-PAID" id="riderOnlinePill">ONLINE</span>
          <span class="pill pill-ACCEPTED" id="riderCapPill">Capacity: 0 / 2</span>
          <button class="btn" onclick="pingRiderLocation()">Send GPS Ping</button>
        </div>
      </div>

      <div class="section-head">
        <h2>New Delivery Offers</h2>
        <span>Accept within 30 seconds before it cascades to another rider</span>
      </div>
      <div id="riderOffers" class="ops-list" style="margin-bottom:26px;"></div>

      <div class="section-head">
        <h2>Active Deliveries</h2>
        <span>Drive to restaurant, confirm pickup, and deliver live</span>
      </div>
      <div id="riderOrders" class="ops-list"></div>
    </section>
  </main>

  <footer>
    <span>© 2026 Tomato Live</span>
    <a href="/docs" target="_blank" rel="noopener">OpenAPI Docs</a>
    <a href="https://github.com/goldmine062/tomato-live" target="_blank" rel="noopener">GitHub</a>
    <a href="https://github.com/goldmine062/tomato-live/blob/main/ARCHITECTURE.md" target="_blank" rel="noopener">Architecture</a>
  </footer>

  <div id="toast" class="toast"></div>

  <script>
    const MENU = [
      { id: 'biryani', name: 'Hyderabadi Dum Biryani', desc: 'Slow-cooked saffron basmati, tender spiced chicken & raita', price: 299, veg: false, tag: 'Bestseller', emoji: '🍛', bg: 'linear-gradient(135deg,#fed7aa,#fb923c)' },
      { id: 'paneer', name: 'Paneer Tikka Masala', desc: 'Char-grilled cottage cheese simmered in rich tomato gravy', price: 249, veg: true, tag: 'Popular', emoji: '🍲', bg: 'linear-gradient(135deg,#fecaca,#f87171)' },
      { id: 'dosa', name: 'Crispy Masala Dosa', desc: 'Golden rice crepe stuffed with spiced potato & coconut chutney', price: 149, veg: true, tag: 'Quick Prep', emoji: '🥞', bg: 'linear-gradient(135deg,#fef08a,#facc15)' },
      { id: 'naan', name: 'Butter Garlic Naan (2 pcs)', desc: 'Tandoor-baked flatbread brushed with roasted garlic butter', price: 89, veg: true, tag: 'Addon', emoji: '🫓', bg: 'linear-gradient(135deg,#fde68a,#f59e0b)' },
      { id: 'coffee', name: 'Classic Cold Coffee', desc: 'Chilled espresso blended with creamy milk & cocoa dust', price: 119, veg: true, tag: 'Chilled', emoji: '🧋', bg: 'linear-gradient(135deg,#e2e8f0,#94a3b8)' },
      { id: 'gulab', name: 'Warm Gulab Jamun (2 pcs)', desc: 'Soft khoya dumplings soaked in cardamom rose syrup', price: 99, veg: true, tag: 'Dessert', emoji: '🍮', bg: 'linear-gradient(135deg,#fbcfe8,#f472b6)' }
    ];

    const REST_COORDS = { lat: 26.8467, lng: 80.9462 };
    const DROP_COORDS = { lat: 26.8550, lng: 80.9550 };

    const state = {
      session: null,
      cart: {},
      activeOrderId: null,
      activeOrder: null,
      sseAbort: null,
      zoneCenter: { lat: 26.8467, lng: 80.9462 },
      dropoffCoords: { lat: 26.8550, lng: 80.9550 },
      riderPos: { lat: 26.8455, lng: 80.9450 },
      autoDriveTimer: null,
      pollTimer: null,
      heartbeatTimer: null
    };

    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.add('show');
      setTimeout(() => el.classList.remove('show'), 2600);
    }

    function applySessionZone(parsed) {
      if (parsed.zoneCenter) {
        state.zoneCenter = parsed.zoneCenter;
        state.dropoffCoords = {
          lat: Number((parsed.zoneCenter.lat + 0.0083).toFixed(6)),
          lng: Number((parsed.zoneCenter.lng + 0.0088).toFixed(6))
        };
        state.riderPos = {
          lat: Number((parsed.zoneCenter.lat - 0.0012).toFixed(6)),
          lng: Number((parsed.zoneCenter.lng - 0.0012).toFixed(6))
        };
      }
    }

    function displayRestaurantName(raw) {
      if (!raw || /^Eval Restaurant/i.test(raw)) return 'Royal Lucknow Kitchen';
      return raw;
    }

    async function ensureSession() {
      const saved = localStorage.getItem('tomato_live_session_v2');
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          const test = await fetch('/api/customer/orders', {
            headers: { Authorization: 'Bearer ' + parsed.customer.token }
          });
          if (test.ok) {
            state.session = parsed;
            applySessionZone(parsed);
            document.getElementById('riderName').textContent = 'Arjun Verma (Partner)';
            return parsed;
          }
        } catch (e) {}
      }

      // Give each demo browser session an isolated zone inside the metro area
      // so concurrent visitors/tests do not steal each other's nearest-rider offers.
      const offsetLat = (Math.random() - 0.5) * 0.28 + 0.14;
      const offsetLng = (Math.random() - 0.5) * 0.28 + 0.14;
      const zoneCenter = {
        lat: Number((26.8467 + offsetLat).toFixed(6)),
        lng: Number((80.9462 + offsetLng).toFixed(6))
      };

      const res = await fetch('/api/eval/actors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          riders: 1,
          restaurants: 1,
          customers: 1,
          near: zoneCenter,
          rider_capacity: 2
        })
      });
      if (!res.ok) throw new Error('Unable to start demo session');
      const data = await res.json();
      state.session = {
        customer: data.customers[0],
        restaurant: data.restaurants[0],
        rider: data.riders[0],
        zoneCenter
      };
      applySessionZone(state.session);
      localStorage.setItem('tomato_live_session_v2', JSON.stringify(state.session));
      document.getElementById('riderName').textContent = 'Arjun Verma (Partner)';
      return state.session;
    }

    function switchTab(tab) {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
      document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + tab));
      if (tab === 'kitchen') refreshKitchen();
      if (tab === 'rider') refreshRider();
      if (tab === 'track' && state.activeOrderId) loadTrackingOrder(state.activeOrderId);
    }

    function renderMenu() {
      const grid = document.getElementById('menuGrid');
      grid.innerHTML = MENU.map(item => {
        const qty = state.cart[item.id] || 0;
        const control = qty === 0
          ? '<button class="btn btn-add" onclick="updateCart(\\'' + item.id + '\\', 1)">ADD</button>'
          : '<div class="qty-ctrl"><button onclick="updateCart(\\'' + item.id + '\\', -1)">−</button><span>' + qty + '</span><button onclick="updateCart(\\'' + item.id + '\\', 1)">+</button></div>';
        return '<div class="dish-card">'
          + '<div class="dish-art" style="background:' + item.bg + '">'
          + '<span class="dish-badge">' + item.tag + '</span>'
          + '<span class="dish-emoji">' + item.emoji + '</span>'
          + '</div>'
          + '<div class="dish-body">'
          + '<div>'
          + '<div class="dish-title"><span class="' + (item.veg ? 'veg-dot' : 'nonveg-dot') + '"></span>' + item.name + '</div>'
          + '<div class="dish-desc">' + item.desc + '</div>'
          + '</div>'
          + '<div class="dish-foot"><span class="price">₹' + item.price + '</span>' + control + '</div>'
          + '</div></div>';
      }).join('');
    }

    function updateCart(id, delta) {
      const next = (state.cart[id] || 0) + delta;
      if (next <= 0) delete state.cart[id];
      else state.cart[id] = next;
      renderMenu();
      renderCart();
    }

    function renderCart() {
      const entries = Object.entries(state.cart);
      const wrap = document.getElementById('cartItems');
      let total = 0;
      let count = 0;
      if (entries.length === 0) {
        wrap.innerHTML = '<div class="cart-empty"><div class="icon">🛒</div>Your bag is empty.<br/>Add delicious dishes to get started.</div>';
      } else {
        wrap.innerHTML = entries.map(([id, qty]) => {
          const item = MENU.find(m => m.id === id);
          const line = item.price * qty;
          total += line;
          count += qty;
          return '<div class="cart-item"><div><strong>' + item.name + '</strong><div style="font-size:12px;color:var(--muted)">₹' + item.price + ' × ' + qty + '</div></div><strong>₹' + line + '</strong></div>';
        }).join('');
      }
      document.getElementById('cartCountLabel').textContent = count + (count === 1 ? ' item' : ' items');
      document.getElementById('subTotal').textContent = '₹' + total;
      document.getElementById('grandTotal').textContent = '₹' + total;
      document.getElementById('placeOrderBtn').disabled = count === 0;
    }

    async function placeAndPayOrder() {
      const btn = document.getElementById('placeOrderBtn');
      btn.disabled = true;
      btn.textContent = 'Placing order…';
      try {
        const s = await ensureSession();
        const items = Object.entries(state.cart).map(([id, qty]) => {
          const m = MENU.find(x => x.id === id);
          return { name: m.name, quantity: qty, unit_price: m.price };
        });
        const addr = document.getElementById('dropoffAddr').value.trim() || '14 MG Marg, Hazratganj, Lucknow';
        const orderRes = await fetch('/api/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + s.customer.token,
            'Idempotency-Key': 'ui-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
          },
          body: JSON.stringify({
            restaurant_id: s.restaurant.id,
            items,
            dropoff: { lat: state.dropoffCoords.lat, lng: state.dropoffCoords.lng, address: addr }
          })
        });
        const order = await orderRes.json();
        if (!orderRes.ok) throw new Error(order.error?.message || 'Failed to place order');

        btn.textContent = 'Confirming payment…';
        const payRes = await fetch('/api/demo/pay/' + order.id, {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + s.customer.token }
        });
        if (!payRes.ok) {
          const err = await payRes.json();
          throw new Error(err.error?.message || 'Payment confirmation failed');
        }

        state.cart = {};
        renderMenu();
        renderCart();
        state.activeOrderId = order.id;
        localStorage.setItem('tomato_live_active_order', order.id);
        document.getElementById('trackBadge').style.display = 'inline-block';
        showToast('Order placed & payment verified!');
        switchTab('track');
        await refreshKitchen();
      } catch (err) {
        showToast(err.message || 'Could not place order');
      } finally {
        btn.disabled = Object.keys(state.cart).length === 0;
        btn.textContent = 'Place Order & Pay Securely';
      }
    }

    function renderStepper(order) {
      const steps = [
        { key: 'PLACED', title: 'Order Placed', sub: 'Sent to Royal Lucknow Kitchen' },
        { key: 'PAID', title: 'Payment Verified', sub: 'Signed webhook confirmed securely' },
        { key: 'ACCEPTED', title: 'Kitchen Preparing', sub: 'Restaurant accepted your order' },
        { key: 'READY', title: 'Ready for Pickup', sub: 'Matching nearest online delivery partner' },
        { key: 'PICKED_UP', title: 'On the Way', sub: 'Rider is heading to your doorstep' },
        { key: 'DELIVERED', title: 'Delivered', sub: 'Enjoy your meal!' }
      ];
      const rank = { PLACED: 0, ACCEPTED: 2, READY: 3, PICKED_UP: 4, DELIVERED: 5, CANCELLED: -1 };
      const curRank = order.status === 'PLACED' && order.payment_status === 'SUCCEEDED' ? 1 : (rank[order.status] ?? 0);

      document.getElementById('orderStepper').innerHTML = steps.map((st, idx) => {
        const cls = order.status === 'CANCELLED' ? '' : (idx < curRank ? 'done' : idx === curRank ? 'current' : '');
        return '<div class="step ' + cls + '">'
          + '<div class="step-circle">' + (idx < curRank ? '✓' : (idx + 1)) + '</div>'
          + '<div><div class="step-title">' + st.title + '</div><div class="step-sub">' + st.sub + '</div></div>'
          + '</div>';
      }).join('') + (order.status === 'CANCELLED'
        ? '<div class="pill pill-CANCELLED" style="align-self:flex-start;margin-top:6px;">Order Cancelled</div>' : '');
    }

    function updateRiderPin(lat, lng) {
      const origin = state.zoneCenter || REST_COORDS;
      const dest = state.dropoffCoords || DROP_COORDS;
      const dLng = dest.lng - origin.lng || 0.0088;
      const dLat = dest.lat - origin.lat || 0.0083;
      const x = Math.max(40, Math.min(560, 120 + ((lng - origin.lng) / dLng) * 360));
      const y = Math.max(40, Math.min(280, 210 - ((lat - origin.lat) / dLat) * 110));
      document.getElementById('riderMarker').setAttribute('transform', 'translate(' + x.toFixed(1) + ',' + y.toFixed(1) + ')');
    }

    function updateTrackUi(order, etaSeconds) {
      state.activeOrder = order;
      document.getElementById('trackEmpty').style.display = 'none';
      document.getElementById('trackContent').style.display = 'grid';
      document.getElementById('trackOrderId').textContent = 'Order #' + order.id.slice(0, 8).toUpperCase() + ' · ₹' + order.total;
      const pill = document.getElementById('trackStatusPill');
      pill.textContent = order.status.replace('_', ' ');
      pill.className = 'pill pill-' + order.status;

      const etaEl = document.getElementById('trackEtaPill');
      if (order.status === 'DELIVERED') etaEl.textContent = 'Delivered';
      else if (order.status === 'CANCELLED') etaEl.textContent = 'Cancelled';
      else if (typeof etaSeconds === 'number' && etaSeconds > 0) etaEl.textContent = '~' + Math.max(1, Math.round(etaSeconds / 60)) + ' min ETA';
      else etaEl.textContent = 'Calculating ETA…';

      const hint = document.getElementById('nextHint');
      const cap = document.getElementById('mapCaption');
      if (order.status === 'PLACED') {
        hint.innerHTML = 'Next: open <strong>Kitchen</strong> tab to accept this paid order.';
        cap.textContent = order.payment_status === 'SUCCEEDED' ? 'Payment verified · Waiting for kitchen' : 'Awaiting payment confirmation';
      } else if (order.status === 'ACCEPTED') {
        hint.innerHTML = 'Next: open <strong>Kitchen</strong> tab and mark food <strong>Ready</strong>.';
        cap.textContent = 'Chef is preparing your meal';
      } else if (order.status === 'READY' && !order.rider_id) {
        hint.innerHTML = 'Next: open <strong>Rider App</strong> to accept the live dispatch offer.';
        cap.textContent = 'Finding nearest online delivery partner…';
      } else if (order.status === 'READY' && order.rider_id) {
        hint.innerHTML = 'Next: open <strong>Rider App</strong> to confirm pickup.';
        cap.textContent = 'Partner assigned · Heading to kitchen';
      } else if (order.status === 'PICKED_UP') {
        hint.innerHTML = 'Use <strong>Auto-Drive</strong> in Rider App to watch live movement!';
        cap.textContent = 'Partner picked up order · En route to your door';
      } else if (order.status === 'DELIVERED') {
        hint.innerHTML = 'Order complete! Place another order anytime.';
        cap.textContent = 'Delivered to your doorstep';
      } else {
        hint.innerHTML = 'This order was cancelled.';
        cap.textContent = 'Order cancelled';
      }

      document.getElementById('cancelOrderBtn').style.display =
        ['PLACED', 'ACCEPTED', 'READY'].includes(order.status) ? 'inline-flex' : 'none';
      renderStepper(order);
    }

    async function loadTrackingOrder(orderId) {
      const s = await ensureSession();
      const res = await fetch('/api/orders/' + orderId, {
        headers: { Authorization: 'Bearer ' + s.customer.token }
      });
      if (!res.ok) return;
      const order = await res.json();
      updateTrackUi(order, order.eta_seconds);
      subscribeSse(orderId);
    }

    async function subscribeSse(orderId) {
      if (state.sseAbort) state.sseAbort.abort();
      const controller = new AbortController();
      state.sseAbort = controller;
      const s = await ensureSession();

      try {
        const resp = await fetch('/api/orders/' + orderId + '/track', {
          headers: { Authorization: 'Bearer ' + s.customer.token },
          signal: controller.signal
        });
        if (!resp.ok || !resp.body) return;
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split('\\n\\n');
          buffer = chunks.pop() || '';
          for (const chunk of chunks) {
            const dataLine = chunk.split('\\n').find(l => l.startsWith('data:'));
            if (!dataLine) continue;
            try {
              const evt = JSON.parse(dataLine.slice(5).trim());
              if (evt.event_type === 'rider.location_updated' && evt.payload) {
                updateRiderPin(evt.payload.lat, evt.payload.lng);
                if (typeof evt.payload.eta_seconds === 'number') {
                  document.getElementById('trackEtaPill').textContent = '~' + Math.max(1, Math.round(evt.payload.eta_seconds / 60)) + ' min ETA';
                }
              } else if (evt.event_type === 'order.status_changed' || evt.event_type === 'rider.assigned' || evt.event_type === 'order.delivered' || evt.event_type === 'order.cancelled' || evt.event_type === 'order.snapshot') {
                if (evt.payload?.rider_location) {
                  updateRiderPin(evt.payload.rider_location.lat, evt.payload.rider_location.lng);
                }
                const fresh = await fetch('/api/orders/' + orderId, {
                  headers: { Authorization: 'Bearer ' + s.customer.token }
                });
                if (fresh.ok) {
                  const o = await fresh.json();
                  updateTrackUi(o, evt.payload?.eta_seconds ?? o.eta_seconds);
                }
              }
            } catch (e) {}
          }
        }
      } catch (e) {}
    }

    async function cancelActiveOrder() {
      if (!state.activeOrderId) return;
      const s = await ensureSession();
      const res = await fetch('/api/orders/' + state.activeOrderId + '/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + s.customer.token },
        body: JSON.stringify({ status: 'CANCELLED', reason: 'Cancelled by customer' })
      });
      if (res.ok) {
        showToast('Order cancelled');
        loadTrackingOrder(state.activeOrderId);
      } else {
        const err = await res.json();
        showToast(err.error?.message || 'Cannot cancel order');
      }
    }

    async function sendSupport(preset) {
      if (!state.activeOrderId) return;
      const input = document.getElementById('chatInput');
      const question = (preset || input.value).trim();
      if (!question) return;
      input.value = '';
      const log = document.getElementById('chatLog');
      log.innerHTML += '<div class="msg user">' + question.replace(/</g, '&lt;') + '</div>';
      log.scrollTop = log.scrollHeight;

      const s = await ensureSession();
      const res = await fetch('/api/support/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + s.customer.token },
        body: JSON.stringify({ order_id: state.activeOrderId, question })
      });
      const data = await res.json();
      const reply = res.ok ? data.answer : (data.error?.message || 'Support unavailable');
      log.innerHTML += '<div class="msg bot">' + reply.replace(/</g, '&lt;') + '</div>';
      log.scrollTop = log.scrollHeight;
    }

    async function refreshKitchen() {
      const s = await ensureSession();
      const res = await fetch('/api/restaurant/orders', {
        headers: { Authorization: 'Bearer ' + s.restaurant.token }
      });
      if (!res.ok) return;
      const { orders } = await res.json();
      const pendingCount = orders.filter(o => o.status === 'PLACED' || o.status === 'ACCEPTED').length;
      const badge = document.getElementById('kitchenBadge');
      badge.textContent = String(pendingCount);
      badge.style.display = pendingCount > 0 ? 'inline-block' : 'none';

      const wrap = document.getElementById('kitchenList');
      if (orders.length === 0) {
        wrap.innerHTML = '<div class="panel" style="color:var(--muted);">No incoming kitchen orders yet. Place one from the Order Food tab!</div>';
        return;
      }
      wrap.innerHTML = orders.map(o => {
        const itemsTxt = (o.items || []).map(i => i.quantity + '× ' + i.name).join(', ');
        let actions = '';
        if (o.status === 'PLACED') {
          actions = '<button class="btn btn-primary" onclick="updateKitchenStatus(\\'' + o.id + '\\', \\'ACCEPTED\\')" ' + (o.payment_status !== 'SUCCEEDED' ? 'disabled' : '') + '>Accept Order</button>';
        } else if (o.status === 'ACCEPTED') {
          actions = '<button class="btn btn-green" onclick="updateKitchenStatus(\\'' + o.id + '\\', \\'READY\\')">Mark Ready for Pickup</button>';
        } else {
          actions = '<button class="btn" onclick="openTrack(\\'' + o.id + '\\')">View Live Track</button>';
        }
        return '<div class="ops-card">'
          + '<div class="ops-top"><div><strong>₹' + o.total + '</strong><div class="ops-id">#' + o.id.slice(0, 8).toUpperCase() + '</div></div>'
          + '<div style="display:flex;gap:6px;"><span class="pill pill-' + (o.payment_status === 'SUCCEEDED' ? 'PAID' : 'PLACED') + '">' + (o.payment_status === 'SUCCEEDED' ? 'PAID' : 'UNPAID') + '</span><span class="pill pill-' + o.status + '">' + o.status.replace('_', ' ') + '</span></div></div>'
          + '<div class="ops-items">' + (itemsTxt || 'Order items') + '</div>'
          + '<div style="font-size:12px;color:var(--muted)">Deliver to: ' + (o.dropoff?.address || 'Hazratganj') + '</div>'
          + '<div class="ops-actions">' + actions + '</div>'
          + '</div>';
      }).join('');
    }

    async function updateKitchenStatus(orderId, status) {
      const s = await ensureSession();
      const res = await fetch('/api/orders/' + orderId + '/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + s.restaurant.token },
        body: JSON.stringify({ status })
      });
      if (res.ok) {
        showToast(status === 'READY' ? 'Marked READY · Dispatching nearest rider!' : 'Order accepted in kitchen');
        if (status === 'READY') {
          // Ensure demo rider is online so dispatch finds them immediately
          await pingRiderLocation(true);
        }
        await refreshKitchen();
        setTimeout(refreshRider, 1200);
      } else {
        const err = await res.json();
        showToast(err.error?.message || 'Action failed');
      }
    }

    async function pingRiderLocation(silent) {
      const s = await ensureSession();
      // Omit seq so backend increments monotonically across page refreshes/tabs
      const res = await fetch('/api/riders/' + s.rider.id + '/location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + s.rider.token },
        body: JSON.stringify({
          lat: Number(state.riderPos.lat.toFixed(6)),
          lng: Number(state.riderPos.lng.toFixed(6))
        })
      });
      if (res.ok) {
        document.getElementById('riderOnlinePill').textContent = 'ONLINE';
        document.getElementById('riderOnlinePill').className = 'pill pill-PAID';
        if (!silent) showToast('GPS ping sent');
      } else if (!silent) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error?.message || 'GPS ping failed');
      }
    }

    async function refreshRider() {
      const s = await ensureSession();
      const [offersRes, ordersRes] = await Promise.all([
        fetch('/api/riders/' + s.rider.id + '/offers', { headers: { Authorization: 'Bearer ' + s.rider.token } }),
        fetch('/api/rider/orders', { headers: { Authorization: 'Bearer ' + s.rider.token } })
      ]);

      const offersData = offersRes.ok ? await offersRes.json() : { offers: [] };
      const ordersData = ordersRes.ok ? await ordersRes.json() : { orders: [], rider: null };

      const offers = offersData.offers || [];
      const orders = ordersData.orders || [];
      const riderInfo = ordersData.rider;
      const activeCount = riderInfo ? riderInfo.active_deliveries : orders.filter(o => o.status === 'READY' || o.status === 'PICKED_UP').length;
      const cap = riderInfo ? riderInfo.capacity : (s.rider.capacity || 2);
      document.getElementById('riderCapPill').textContent = 'Capacity: ' + activeCount + ' / ' + cap;

      if (riderInfo) {
        const onlinePill = document.getElementById('riderOnlinePill');
        onlinePill.textContent = riderInfo.is_online ? 'ONLINE' : 'OFFLINE';
        onlinePill.className = 'pill ' + (riderInfo.is_online ? 'pill-PAID' : 'pill-CANCELLED');
      }

      const badge = document.getElementById('riderBadge');
      badge.textContent = String(offers.length);
      badge.style.display = offers.length > 0 ? 'inline-block' : 'none';

      const offerWrap = document.getElementById('riderOffers');
      if (offers.length === 0) {
        offerWrap.innerHTML = '<div class="panel" style="color:var(--muted);">No new offers right now. Mark an order Ready in the Kitchen tab to receive one!</div>';
      } else {
        offerWrap.innerHTML = offers.map(of => {
          const secsLeft = Math.max(0, Math.round((new Date(of.expires_at).getTime() - Date.now()) / 1000));
          const pct = Math.min(100, (secsLeft / 30) * 100);
          return '<div class="ops-card">'
            + '<div class="ops-top"><div><strong>New Pickup Offer</strong><div class="ops-id">Order #' + of.order_id.slice(0, 8).toUpperCase() + ' · ' + (of.distance_meters || 450) + 'm away</div></div>'
            + '<span class="pill pill-READY">' + secsLeft + 's left</span></div>'
            + '<div class="timer-bar"><div class="timer-fill" style="width:' + pct + '%"></div></div>'
            + '<div class="ops-actions"><button class="btn btn-primary btn-full" onclick="acceptOffer(\\'' + of.offer_id + '\\', \\'' + of.order_id + '\\')">Accept Delivery</button></div>'
            + '</div>';
        }).join('');
      }

      const ordWrap = document.getElementById('riderOrders');
      if (orders.length === 0) {
        ordWrap.innerHTML = '<div class="panel" style="color:var(--muted);">No active deliveries assigned yet.</div>';
      } else {
        ordWrap.innerHTML = orders.map(o => {
          let actions = '';
          if (o.status === 'READY') {
            actions = '<button class="btn btn-primary" onclick="updateRiderOrder(\\'' + o.id + '\\', \\'PICKED_UP\\')">Confirm Pickup</button>';
          } else if (o.status === 'PICKED_UP') {
            actions = '<button class="btn" onclick="startAutoDrive(\\'' + o.id + '\\')">Auto-Drive to Customer</button>'
              + '<button class="btn btn-green" onclick="updateRiderOrder(\\'' + o.id + '\\', \\'DELIVERED\\')">Mark Delivered</button>';
          } else {
            actions = '<span style="font-size:12.5px;color:var(--green);font-weight:700;">Completed ✓</span>';
          }
          return '<div class="ops-card">'
            + '<div class="ops-top"><div><strong>' + displayRestaurantName(o.restaurant_name) + '</strong><div class="ops-id">#' + o.id.slice(0, 8).toUpperCase() + ' · ₹' + o.total + '</div></div>'
            + '<span class="pill pill-' + o.status + '">' + o.status.replace('_', ' ') + '</span></div>'
            + '<div style="font-size:12.5px;color:var(--muted)">Dropoff: ' + (o.dropoff?.address || 'Hazratganj, Lucknow') + '</div>'
            + '<div class="ops-actions">' + actions + '</div>'
            + '</div>';
        }).join('');
      }
    }

    async function acceptOffer(offerId, orderId) {
      const s = await ensureSession();
      const res = await fetch('/api/riders/' + s.rider.id + '/offers/' + offerId + '/accept', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + s.rider.token }
      });
      if (res.ok) {
        showToast('Delivery accepted!');
        state.activeOrderId = orderId;
        await refreshRider();
      } else {
        const err = await res.json();
        showToast(err.error?.message || 'Could not accept offer');
        refreshRider();
      }
    }

    async function updateRiderOrder(orderId, status) {
      const s = await ensureSession();
      const res = await fetch('/api/orders/' + orderId + '/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + s.rider.token },
        body: JSON.stringify({ status })
      });
      if (res.ok) {
        if (status === 'DELIVERED' && state.autoDriveTimer) {
          clearInterval(state.autoDriveTimer);
          state.autoDriveTimer = null;
        }
        showToast(status === 'PICKED_UP' ? 'Order picked up!' : 'Order delivered!');
        await refreshRider();
      } else {
        const err = await res.json();
        showToast(err.error?.message || 'Update failed');
      }
    }

    function startAutoDrive(orderId) {
      if (state.autoDriveTimer) clearInterval(state.autoDriveTimer);
      state.activeOrderId = orderId;
      state.riderPos.lat = state.zoneCenter.lat;
      state.riderPos.lng = state.zoneCenter.lng;
      let step = 0;
      const totalSteps = 8;
      showToast('Live GPS drive started — switch to Live Tracking!');
      switchTab('track');
      state.autoDriveTimer = setInterval(async () => {
        step += 1;
        const t = Math.min(1, step / totalSteps);
        state.riderPos.lat = state.zoneCenter.lat + (state.dropoffCoords.lat - state.zoneCenter.lat) * t;
        state.riderPos.lng = state.zoneCenter.lng + (state.dropoffCoords.lng - state.zoneCenter.lng) * t;
        await pingRiderLocation(true);
        if (step >= totalSteps) {
          clearInterval(state.autoDriveTimer);
          state.autoDriveTimer = null;
          showToast('Rider arrived near customer!');
        }
      }, 1800);
    }

    function openTrack(orderId) {
      state.activeOrderId = orderId;
      localStorage.setItem('tomato_live_active_order', orderId);
      switchTab('track');
    }

    async function boot() {
      renderMenu();
      renderCart();
      await ensureSession();
      const savedOrder = localStorage.getItem('tomato_live_active_order');
      if (savedOrder) {
        state.activeOrderId = savedOrder;
        document.getElementById('trackBadge').style.display = 'inline-block';
      }
      await pingRiderLocation(true);
      await refreshKitchen();
      await refreshRider();

      // Always poll Kitchen & Rider badges so live offer alerts appear on every tab
      state.pollTimer = setInterval(() => {
        refreshKitchen();
        refreshRider();
      }, 2500);

      // Keep demo rider online with a 20s GPS heartbeat (avoids 60s silent offline expiry)
      state.heartbeatTimer = setInterval(() => {
        if (!state.autoDriveTimer) {
          pingRiderLocation(true);
        }
      }, 20000);
    }

    boot().catch(() => {});
  </script>
</body>
</html>`;
}
