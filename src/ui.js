function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function formatUsd(value) {
  return Number.isFinite(value) ? `$${value.toFixed(2)}` : '$—';
}

function formatExpiring(item) {
  const amount = item && Number.isFinite(item.amountUsd) ? `$${item.amountUsd.toFixed(2)}` : '$—';
  const expires = item && typeof item.expiresAt === 'string' && item.expiresAt
    ? item.expiresAt.slice(0, 10)
    : '—';
  return `${amount} @ ${expires}`;
}

function balanceSourceLabel(source) {
  if (source === 'dashboard') return 'Dashboard 会话';
  if (source === 'team-management') return 'Team Management API';
  return '未知来源';
}

function balanceBlock(balance) {
  if (!balance || balance.configured !== true) {
    return '<div class="balance-empty">' +
      '<div class="balance-state">未配置</div>' +
      '<p class="balance-hint">未配置 Exa 余额查询。设置 <code>EXA_DASHBOARD_COOKIE</code> 或 <code>EXA_SERVICE_KEY</code>。</p>' +
      '</div>';
  }
  if (!balance.ok) {
    return '<div class="balance-empty">' +
      '<div class="balance-state bad">读取失败</div>' +
      '<p class="balance-hint bad">余额读取失败：' + escapeHtml(balance.error || '未知错误') + '</p>' +
      '</div>';
  }

  const source = balanceSourceLabel(balance.source);
  const amount = formatUsd(balance.creditsUsd);
  const amountHtml = amount.startsWith('$')
    ? '<span class="cur">$</span>' + escapeHtml(amount.slice(1))
    : escapeHtml(amount);
  const expiring = Array.isArray(balance.expiringCredits) ? balance.expiringCredits : [];
  const expiringHtml = expiring.length > 0
    ? '<div class="expiring"><span class="cal" aria-hidden="true">&#9679;</span><span>到期：' +
      escapeHtml(expiring.map(formatExpiring).join('；')) + '</span></div>'
    : '';

  return '<div class="label">Team balance</div>' +
    '<div class="amount">' + amountHtml + '</div>' +
    '<div class="source"><span class="dot"></span>' + escapeHtml(source) + '</div>' +
    '<p class="sr-only">余额 ' + escapeHtml(amount) + '</p>' +
    expiringHtml;
}

const PAGE_STYLE = `
  :root {
    color-scheme: dark;
    --bg: #08090a;
    --panel: #0f1011;
    --surface: #191a1b;
    --surface-2: #23252a;
    --text: #f7f8f8;
    --body-text: #d0d6e0;
    --muted: #8a8f98;
    --dim: #62666d;
    --border: rgba(255,255,255,.08);
    --border-strong: rgba(255,255,255,.14);
    --accent: #7170ff;
    --accent-bg: #5e6ad2;
    --accent-soft: rgba(113,112,255,.12);
    --green: #10b981;
    --amber: #f59e0b;
    --red: #ef4444;
    --progress-track: rgba(255,255,255,.06);
    --shadow: inset 0 1px 0 rgba(255,255,255,.04), 0 12px 32px rgba(0,0,0,.32);
  }
  [data-theme="light"] {
    color-scheme: light;
    --bg: #f7f8f8;
    --panel: #ffffff;
    --surface: #ffffff;
    --surface-2: #f3f4f5;
    --text: #141516;
    --body-text: #141516;
    --muted: #62666d;
    --dim: #8a8f98;
    --border: rgba(20,21,22,.09);
    --border-strong: rgba(20,21,22,.16);
    --accent: #5e6ad2;
    --accent-bg: #5e6ad2;
    --accent-soft: rgba(94,106,210,.10);
    --green: #059669;
    --amber: #b45309;
    --red: #dc2626;
    --progress-track: rgba(20,21,22,.08);
    --shadow: 0 1px 2px rgba(0,0,0,.04), 0 12px 32px rgba(0,0,0,.06);
  }
  * { box-sizing: border-box; }
  html, body { min-height: 100%; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: Inter, "SF Pro Display", -apple-system, "Segoe UI", system-ui, sans-serif;
    font-feature-settings: "cv01", "ss03";
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
    transition: background-color .2s ease, color .2s ease;
  }
  .app { max-width: 1200px; margin: 0 auto; padding: 0 24px 56px; }
  .mono { font-family: ui-monospace, "Cascadia Code", "SFMono-Regular", Menlo, Consolas, monospace; }
  .sr-only {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
  [hidden] { display: none !important; }
  .dim { color: var(--dim); }
  .truncate { display: block; max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .topbar {
    position: sticky; top: 0; z-index: 20;
    display: flex; align-items: center; gap: 16px;
    height: 64px; margin: 0 -24px; padding: 0 24px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
  }
  .brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .mark {
    width: 32px; height: 32px; display: grid; place-items: center;
    border: 1px solid var(--border-strong); border-radius: 8px;
    background: var(--surface); color: var(--accent); flex: none;
  }
  .mark svg { width: 18px; height: 18px; }
  .brand-text { display: flex; flex-direction: column; min-width: 0; }
  .brand-name { font-size: 15px; font-weight: 590; letter-spacing: -.18px; white-space: nowrap; }
  .brand-sub { color: var(--dim); font-size: 11px; letter-spacing: .02em; white-space: nowrap; }
  .pill {
    display: inline-flex; align-items: center; gap: 7px;
    min-height: 28px; padding: 0 10px;
    border: 1px solid var(--border-strong); border-radius: 999px;
    color: var(--muted); font-size: 11px; font-weight: 510; white-space: nowrap;
  }
  .pill.live { color: var(--text); border-color: color-mix(in srgb, var(--green) 34%, var(--border)); }
  .pill.warn { color: var(--amber); border-color: color-mix(in srgb, var(--amber) 38%, var(--border)); }
  .pill.bad { color: var(--red); border-color: color-mix(in srgb, var(--red) 38%, var(--border)); }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--green); box-shadow: 0 0 0 3px color-mix(in srgb, var(--green) 14%, transparent); }
  .dot.small { width: 5px; height: 5px; box-shadow: none; background: var(--accent); }
  .dot.warn { background: var(--amber); box-shadow: 0 0 0 3px color-mix(in srgb, var(--amber) 14%, transparent); }
  .dot.bad { background: var(--red); box-shadow: 0 0 0 3px color-mix(in srgb, var(--red) 14%, transparent); }
  .dot.dim { background: var(--dim); box-shadow: none; }
  .pill.bad .dot { background: var(--red); box-shadow: 0 0 0 3px color-mix(in srgb, var(--red) 14%, transparent); }
  .pill.warn .dot { background: var(--amber); box-shadow: 0 0 0 3px color-mix(in srgb, var(--amber) 14%, transparent); }
  .spacer { flex: 1; }
  .controls { display: flex; align-items: center; gap: 8px; }
  .icon-btn, .ghost-btn {
    min-height: 44px;
    border: 1px solid var(--border-strong); border-radius: 7px;
    background: color-mix(in srgb, var(--surface) 76%, transparent);
    color: var(--muted); cursor: pointer; font: inherit; font-size: 12px;
    transition: background .15s ease, color .15s ease, border-color .15s ease, transform .05s ease;
  }
  .icon-btn { width: 44px; display: grid; place-items: center; }
  .ghost-btn { padding: 0 12px; display: inline-flex; align-items: center; gap: 8px; }
  .icon-btn:hover, .ghost-btn:hover { color: var(--text); border-color: color-mix(in srgb, var(--accent) 35%, var(--border-strong)); background: var(--surface-2); }
  .icon-btn:active, .ghost-btn:active { transform: translateY(1px); }
  .icon-btn:focus-visible, .ghost-btn:focus-visible, .row-btn:focus-visible, .token-input:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 70%, transparent); outline-offset: 2px;
  }
  .icon-btn svg, .ghost-btn svg { width: 15px; height: 15px; }
  .ghost-btn .spinner { width: 13px; height: 13px; border: 1.5px solid var(--dim); border-top-color: var(--accent); border-radius: 50%; }
  .ghost-btn.spinning .spinner { animation: spin .7s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .ghost-btn.spinning .spinner { animation: none; }
    body, .app { transition: none; }
  }
  .banner {
    margin-top: 18px; padding: 10px 12px; border-radius: 7px;
    border: 1px solid color-mix(in srgb, var(--red) 32%, var(--border));
    background: color-mix(in srgb, var(--red) 9%, transparent);
    color: var(--red); font-size: 12px;
  }
  .banner.warn {
    border-color: color-mix(in srgb, var(--amber) 34%, var(--border));
    background: color-mix(in srgb, var(--amber) 8%, transparent);
    color: var(--amber);
  }
  .page-head { display: flex; align-items: flex-end; gap: 24px; padding: 36px 0 22px; }
  .page-head .eyebrow { color: var(--dim); font-size: 10px; font-weight: 510; letter-spacing: .14em; text-transform: uppercase; margin-bottom: 9px; }
  .page-head h2 { margin: 0; font-size: 30px; line-height: 1.06; font-weight: 510; letter-spacing: -1.1px; }
  .page-head .sub { margin: 8px 0 0; color: var(--muted); font-size: 13px; max-width: 580px; }
  .page-head .updated { margin-left: auto; color: var(--dim); font-size: 10px; letter-spacing: .1em; white-space: nowrap; }
  .kpi-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 9px;
    box-shadow: var(--shadow);
  }
  .kpi { padding: 17px 18px 15px; min-height: 132px; display: flex; flex-direction: column; gap: 10px; position: relative; overflow: hidden; }
  .kpi::before { content: ""; position: absolute; inset: 0 0 auto; height: 1px; background: linear-gradient(90deg, transparent, rgba(255,255,255,.10), transparent); opacity: .5; }
  .kpi-label { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 11px; font-weight: 510; letter-spacing: .01em; }
  .kpi-label .glyph { width: 24px; height: 24px; border-radius: 6px; display: grid; place-items: center; color: var(--accent); background: var(--accent-soft); border: 1px solid color-mix(in srgb, var(--accent) 22%, transparent); }
  .kpi-label .glyph svg { width: 13px; height: 13px; }
  .kpi-value { margin-top: auto; display: flex; align-items: baseline; gap: 8px; min-height: 31px; }
  .kpi-value strong { font-size: 30px; line-height: 1; letter-spacing: -1.2px; font-weight: 510; }
  .kpi-value span { color: var(--muted); font-size: 12px; }
  .kpi-foot { color: var(--dim); font-size: 11px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .kpi-foot .mono { color: var(--muted); font-size: 10px; }
  .progress { height: 5px; border-radius: 99px; background: var(--progress-track); overflow: hidden; }
  .progress > span { display: block; height: 100%; border-radius: inherit; background: var(--accent); transition: width .25s ease; }
  .progress.green > span { background: var(--green); }
  .progress.amber > span { background: var(--amber); }
  .progress.red > span { background: var(--red); }
  .kpi .progress { margin-top: 2px; }
  .section { margin-top: 34px; }
  .section-head { display: flex; align-items: baseline; gap: 12px; padding-bottom: 11px; border-bottom: 1px solid var(--border); }
  .section-head h3 { margin: 0; font-size: 14px; font-weight: 590; letter-spacing: -.16px; }
  .section-head .count { color: var(--dim); font-size: 11px; }
  .section-head .right { margin-left: auto; color: var(--dim); font-size: 11px; }
  .table-wrap { margin-top: 10px; border: 1px solid var(--border); border-radius: 9px; overflow: hidden; background: var(--surface); }
  .table-wrap.compact { margin-top: 0; }
  .table-wrap .loading-state { padding: 22px 16px; color: var(--dim); font-size: 12px; }
  table { width: 100%; border-collapse: collapse; }
  thead th {
    text-align: left; padding: 10px 14px; color: var(--dim);
    font-size: 10px; font-weight: 510; letter-spacing: .08em; text-transform: uppercase;
    background: color-mix(in srgb, var(--panel) 55%, var(--surface));
    border-bottom: 1px solid var(--border); white-space: nowrap;
  }
  tbody td { padding: 13px 14px; border-bottom: 1px solid var(--border); vertical-align: middle; }
  tbody tr:last-child td { border-bottom: 0; }
  tbody tr:hover td { background: color-mix(in srgb, var(--accent) 4%, transparent); }
  .key-cell { display: flex; align-items: center; gap: 9px; min-width: 0; }
  .key-id { width: 22px; height: 22px; border-radius: 50%; border: 1px solid var(--border-strong); display: grid; place-items: center; color: var(--dim); font-size: 10px; flex: none; }
  .key-mask { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .status { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; color: var(--green); white-space: nowrap; }
  .status .s-dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
  .status.cool { color: var(--amber); }
  .status.bad { color: var(--red); }
  .usage-cell { min-width: 190px; }
  .usage-top { display: flex; justify-content: space-between; gap: 12px; color: var(--dim); font-size: 10px; margin-bottom: 6px; }
  .usage-top .mono { color: var(--muted); font-size: 10px; }
  .bar-row { display: flex; align-items: center; gap: 8px; }
  .bar-row .progress { flex: 1; }
  .bar-row .pct { color: var(--muted); font-size: 10px; min-width: 34px; text-align: right; }
  .stat-num { font-size: 15px; font-weight: 510; letter-spacing: -.3px; }
  .stat-sub { color: var(--dim); font-size: 10px; }
  .rate-cell { min-width: 120px; }
  .rate-track { display: flex; align-items: center; gap: 9px; }
  .rate-track .progress { flex: 1; height: 4px; }
  .rate-track .pct { color: var(--muted); font-size: 10px; min-width: 36px; text-align: right; }
  .badge {
    display: inline-flex; align-items: center; height: 22px; padding: 0 7px;
    border: 1px solid var(--border-strong); border-radius: 5px;
    color: var(--muted); font-family: ui-monospace, "Cascadia Code", monospace; font-size: 10px;
  }
  .badge.ok { color: var(--green); border-color: color-mix(in srgb, var(--green) 28%, var(--border)); }
  .badge.warn { color: var(--amber); border-color: color-mix(in srgb, var(--amber) 28%, var(--border)); }
  .badge.err { color: var(--red); border-color: color-mix(in srgb, var(--red) 28%, var(--border)); }
  .row-btn { border: 0; background: none; color: var(--dim); font: inherit; font-size: 11px; cursor: pointer; padding: 8px; border-radius: 5px; min-height: 36px; }
  .row-btn:hover { color: var(--text); background: var(--surface-2); }
  .details { margin: 0; }
  .details summary { cursor: pointer; color: var(--dim); font-size: 11px; list-style: none; }
  .details summary:hover { color: var(--text); }
  .details summary::after { content: " ▾"; color: var(--dim); }
  .details pre {
    white-space: pre-wrap; word-break: break-all; font-size: 11px;
    background: color-mix(in srgb, var(--panel) 70%, transparent);
    border: 1px solid var(--border); border-radius: 6px;
    padding: 10px; max-height: 260px; overflow: auto; margin: 8px 0 6px;
    font-family: ui-monospace, "Cascadia Code", "SFMono-Regular", Menlo, Consolas, monospace;
    color: var(--body-text);
  }
  .details .copy-btn { color: var(--accent); }
  .exa-grid { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1.95fr); gap: 12px; margin-top: 12px; align-items: start; }
  .balance-card { padding: 20px; display: flex; flex-direction: column; gap: 12px; min-height: 176px; }
  .balance-card .label { color: var(--dim); font-size: 10px; letter-spacing: .1em; text-transform: uppercase; }
  .balance-card .amount { font-size: 42px; line-height: 1; letter-spacing: -2px; font-weight: 510; }
  .balance-card .amount .cur { font-size: 19px; letter-spacing: -.5px; color: var(--muted); margin-right: 2px; }
  .balance-card .source { display: flex; align-items: center; gap: 7px; color: var(--muted); font-size: 11px; }
  .balance-card .source .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }
  .balance-empty { display: flex; flex-direction: column; gap: 8px; }
  .balance-state { font-size: 22px; font-weight: 510; letter-spacing: -.5px; color: var(--muted); }
  .balance-state.bad { color: var(--red); }
  .balance-hint { margin: 0; color: var(--dim); font-size: 11px; line-height: 1.7; overflow-wrap: anywhere; }
  .balance-hint.bad { color: var(--red); }
  .balance-hint code { font-family: ui-monospace, "Cascadia Code", monospace; color: var(--muted); }
  .expiring {
    margin-top: auto; border: 1px solid color-mix(in srgb, var(--amber) 26%, var(--border));
    background: color-mix(in srgb, var(--amber) 8%, transparent); border-radius: 7px;
    padding: 10px 11px; color: var(--amber); font-size: 11px;
    display: flex; gap: 8px; align-items: center; overflow-wrap: anywhere;
  }
  .expiring .cal { width: 18px; height: 18px; flex: none; display: grid; place-items: center; border-radius: 5px; background: color-mix(in srgb, var(--amber) 16%, transparent); font-size: 10px; }
  .token-card { max-width: 430px; padding: 20px; margin-top: 22px; }
  .token-card h4 { margin: 0 0 4px; font-size: 14px; font-weight: 590; }
  .token-card p { margin: 0 0 14px; color: var(--muted); font-size: 12px; }
  .token-row { display: flex; gap: 8px; }
  .token-input {
    flex: 1; min-height: 44px; border: 1px solid var(--border-strong); border-radius: 7px;
    background: var(--panel); color: var(--text); padding: 0 11px; font: inherit; font-size: 12px; min-width: 0;
  }
  .token-input::placeholder { color: var(--dim); }
  .token-row .ghost-btn { background: var(--accent-bg); color: #fff; border-color: transparent; }
  .token-row .ghost-btn:hover { background: var(--accent); color: #fff; }
  .token-error { margin: 10px 0 0; color: var(--red); font-size: 11px; }
  .note { margin: 14px 0 0; color: var(--dim); font-size: 11px; line-height: 1.7; }
  .footer { margin-top: 28px; padding-top: 14px; border-top: 1px solid var(--border); display: flex; gap: 16px; align-items: baseline; color: var(--dim); font-size: 10px; }
  .footer .grow { flex: 1; }
  .toast {
    position: fixed; right: 22px; bottom: 22px; z-index: 40;
    background: var(--surface-2); color: var(--text); border: 1px solid var(--border-strong);
    border-radius: 8px; padding: 9px 12px; font-size: 11px;
    opacity: 0; transform: translateY(6px); pointer-events: none;
    transition: opacity .18s ease, transform .18s ease; box-shadow: var(--shadow);
  }
  .toast.show { opacity: 1; transform: translateY(0); }
  @media (max-width: 900px) {
    .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .exa-grid { grid-template-columns: minmax(0, 1fr); }
    .page-head { align-items: flex-start; flex-wrap: wrap; }
    .page-head .updated { margin-left: 0; }
  }
  @media (max-width: 620px) {
    .app { padding: 0 14px 40px; }
    .topbar { margin: 0 -14px; padding: 0 14px; height: 58px; gap: 8px; }
    .brand-sub { display: none; }
    .brand-name { font-size: 13px; }
    .pill.live { display: none; }
    .kpi-grid { grid-template-columns: minmax(0, 1fr); }
    .page-head { padding: 26px 0 18px; }
    .page-head h2 { font-size: 25px; letter-spacing: -.9px; }
    .section { margin-top: 26px; }
    .table-wrap { overflow-x: auto; }
    table { min-width: 640px; }
    .footer { flex-wrap: wrap; }
    .icon-btn, .ghost-btn, .token-input { min-height: 44px; }
  }
`;

const PAGE_SCRIPT = `
  (function () {
    'use strict';

    function esc(value) {
      return String(value).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    function isNum(value) {
      return typeof value === 'number' && Number.isFinite(value);
    }

    function num(value) {
      return isNum(value) ? value.toLocaleString('en-US') : '—';
    }

    function usd(value) {
      return isNum(value) ? '$' + value.toFixed(2) : '$—';
    }

    function pctText(value) {
      return isNum(value) ? value.toFixed(1) + '%' : '—';
    }

    function cooldownSeconds(key) {
      return Math.ceil((key && key.cooldownRemainingMs || 0) / 1000);
    }

    function pickNumber() {
      for (var i = 0; i < arguments.length; i += 1) {
        if (isNum(arguments[i])) return arguments[i];
      }
      return null;
    }

    function firstDate(values) {
      for (var i = 0; i < values.length; i += 1) {
        var value = values[i];
        if (typeof value === 'string' && value) return value.slice(0, 10);
        if (isNum(value)) {
          try { return new Date(value).toISOString().slice(0, 10); } catch (error) { /* ignore */ }
        }
      }
      return '—';
    }

    function sourceLabel(source) {
      if (source === 'dashboard') return 'Dashboard 会话';
      if (source === 'team-management') return 'Team Management API';
      return '未知来源';
    }

    function expiringText(item) {
      var amount = item && isNum(item.amountUsd) ? '$' + item.amountUsd.toFixed(2) : '$—';
      var expires = item && typeof item.expiresAt === 'string' && item.expiresAt
        ? item.expiresAt.slice(0, 10)
        : '—';
      return amount + ' @ ' + expires;
    }

    function statusPill(kind, text) {
      var cls = kind === 'bad' ? 'status bad' : kind === 'warn' ? 'status cool' : 'status';
      return '<span class="' + cls + '"><span class="s-dot"></span>' + esc(text) + '</span>';
    }

    function statusCodeBadge(code) {
      if (!isNum(code)) return '<span class="badge">—</span>';
      if (code === 200) return '<span class="badge ok">' + esc(code) + '</span>';
      if (code === 429) return '<span class="badge warn">' + esc(code) + '</span>';
      if (code >= 500) return '<span class="badge err">' + esc(code) + '</span>';
      return '<span class="badge">' + esc(code) + '</span>';
    }

    function progressTone(value, total, failed) {
      if (failed) return 'red';
      if (!isNum(value) || !isNum(total) || total <= 0) return '';
      var percent = value / total * 100;
      if (percent >= 100) return 'red';
      if (percent > 80) return 'amber';
      return '';
    }

    function progressBar(value, total, tone, label) {
      var width = 0;
      if (isNum(value) && isNum(total) && total > 0) {
        width = Math.min(100, Math.max(0, value / total * 100));
      }
      return '<div class="progress ' + (tone || '') + '" aria-label="' + esc(label || '') + '">' +
        '<span style="width:' + width.toFixed(1) + '%"></span></div>';
    }

    function rateTone(rate) {
      if (!isNum(rate)) return '';
      if (rate >= 0.95) return 'green';
      if (rate >= 0.8) return 'amber';
      return 'red';
    }

    function usageSummary(usage) {
      var u = usage || {};
      var json = u.json && typeof u.json === 'object' ? u.json : {};
      var units = json.units && typeof json.units === 'object' ? json.units : {};
      var plan = json.plan && typeof json.plan === 'object' && json.plan.name
        ? String(json.plan.name)
        : json.planName ? String(json.planName) : '';
      return {
        ok: u.ok === true,
        consumed: pickNumber(units.consumed, units.used, json.consumed, json.used, json.unitsUsed),
        included: pickNumber(units.included, units.total, json.included, json.total, json.quota, json.limit),
        remaining: pickNumber(units.remaining, json.remaining),
        plan: plan,
        reset: firstDate([
          json.billingPeriod && json.billingPeriod.end,
          json.periodEnd,
          json.cycleEnd,
          json.billingPeriodEnd,
          json.currentPeriodEnd,
          json.resetAt,
          json.resetDate,
          json.resetsAt,
        ]),
      };
    }

    function accountUsage(keys) {
      for (var i = 0; i < keys.length; i += 1) {
        var summary = usageSummary(keys[i].usage);
        if (summary.ok && (isNum(summary.consumed) || isNum(summary.included))) return summary;
      }
      return null;
    }

    function browserlessStatus(key) {
      if (key.coolingDown) return { kind: 'warn', text: '冷却 ' + cooldownSeconds(key) + 's' };
      if (key.usage && key.usage.ok === false) return { kind: 'bad', text: '错误' };
      return { kind: 'ok', text: '正常' };
    }

    function exaStatus(key) {
      if (key.coolingDown) return { kind: 'warn', text: '冷却 ' + cooldownSeconds(key) + 's' };
      var stats = key.stats || {};
      if (isNum(stats.lastStatusCode) && stats.lastStatusCode >= 400) return { kind: 'bad', text: '错误' };
      if (isNum(stats.failures) && stats.failures > 0 && (!isNum(stats.successes) || stats.successes === 0)) {
        return { kind: 'bad', text: '错误' };
      }
      return { kind: 'ok', text: '正常' };
    }

    var detailStore = {};

    function renderBrowserlessTable(keys) {
      if (!Array.isArray(keys) || keys.length === 0) {
        return '<div class="loading-state">未配置 Browserless Key。设置 <code>KEYS</code> 后这里会显示 Key 列表。</div>';
      }
      var rows = keys.map(function (key) {
        var summary = usageSummary(key.usage);
        var status = browserlessStatus(key);
        var quota;
        if (key.usage && key.usage.ok === false) {
          var failure = key.usage.error ? String(key.usage.error) : '未知错误';
          quota = '<div class="usage-top"><span class="bad">用量查询失败</span></div>' +
            progressBar(1, 1, 'red', '用量查询失败') +
            '<div class="stat-sub truncate" title="' + esc(failure) + '">' + esc(failure) + '</div>';
        } else if (isNum(summary.consumed) || isNum(summary.included)) {
          var used = isNum(summary.consumed) ? summary.consumed : 0;
          var included = isNum(summary.included) ? summary.included : null;
          quota = '<div class="usage-top"><span class="mono">' + num(used) + ' / ' +
            (included === null ? '—' : num(included)) + ' units</span><span class="mono">' +
            (included && included > 0 ? pctText(used / included * 100) : '—') + '</span></div>' +
            progressBar(used, included, progressTone(used, included, false), '账号用量');
        } else {
          quota = '<div class="usage-top"><span>用量数据不可用</span></div>' + progressBar(0, 1, '', '用量数据不可用');
        }

        var payload = JSON.stringify({ id: key.id, masked: key.masked, usage: key.usage }, null, 2);
        detailStore['browserless-' + key.id] = payload;
        var details = '<details class="details"><summary>详情</summary><pre>' + esc(payload) + '</pre>' +
          '<button class="row-btn copy-btn" type="button" data-copy-kind="browserless" data-copy-id="' +
          esc(key.id) + '">复制 JSON</button></details>';

        return '<tr>' +
          '<td class="mono">#' + esc(key.id) + '</td>' +
          '<td><code class="key-mask mono">' + esc(key.masked || '—') + '</code></td>' +
          '<td>' + statusPill(status.kind, status.text) + '</td>' +
          '<td class="usage-cell">' + quota + '</td>' +
          '<td><span class="mono">' + esc(summary.reset) + '</span>' +
          (summary.plan ? '<div class="stat-sub truncate" title="' + esc(summary.plan) + '">' + esc(summary.plan) + '</div>' : '') +
          '</td>' +
          '<td>' + details + '</td>' +
          '</tr>';
      }).join('');
      return '<table><thead><tr><th>#id</th><th>Key</th><th>状态</th><th>配额</th><th>重置</th><th></th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table>';
    }

    function renderExaTable(exa) {
      var box = exa || {};
      if (box.configured !== true) {
        return '<div class="loading-state">未配置 Exa Key。设置 <code>EXA_KEYS</code> 后这里会显示 Exa Key。</div>';
      }
      var keys = Array.isArray(box.keys) ? box.keys : [];
      if (keys.length === 0) {
        return '<div class="loading-state">没有可用的 Exa Key。</div>';
      }
      var rows = keys.map(function (key) {
        var stats = key.stats || {};
        var attempts = isNum(stats.attempts) ? stats.attempts : 0;
        var successes = isNum(stats.successes) ? stats.successes : 0;
        var failures = isNum(stats.failures) ? stats.failures : 0;
        var rate = attempts > 0 ? successes / attempts : null;
        var lastError = stats.lastError ? String(stats.lastError) : '';
        var status = exaStatus(key);
        var payload = JSON.stringify({ id: key.id, masked: key.masked, stats: stats }, null, 2);
        detailStore['exa-' + key.id] = payload;
        var details = '<details class="details"><summary>详情</summary><pre>' + esc(payload) + '</pre>' +
          '<button class="row-btn copy-btn" type="button" data-copy-kind="exa" data-copy-id="' +
          esc(key.id) + '">复制 JSON</button></details>';
        var errorCell = lastError
          ? '<span class="mono truncate" title="' + esc(lastError) + '">' + esc(lastError) + '</span>'
          : '<span class="dim">—</span>';
        return '<tr>' +
          '<td class="mono">#' + esc(key.id) + '</td>' +
          '<td><code class="key-mask mono">' + esc(key.masked || '—') + '</code></td>' +
          '<td>' + statusPill(status.kind, status.text) + '</td>' +
          '<td><span class="stat-num mono">' + num(attempts) + '</span><div class="stat-sub">attempts</div></td>' +
          '<td class="rate-cell"><div class="rate-track">' +
          progressBar(rate === null ? 0 : rate * 100, 100, rateTone(rate), '成功率') +
          '<span class="pct">' + (rate === null ? '—' : pctText(rate * 100)) + '</span></div></td>' +
          '<td>' + statusCodeBadge(stats.lastStatusCode) + '</td>' +
          '<td>' + errorCell + '</td>' +
          '<td>' + details + '</td>' +
          '</tr>';
      }).join('');
      return '<table><thead><tr><th>#id</th><th>Key</th><th>状态</th><th>Attempts</th><th>成功率</th><th>最后状态</th><th>最后错误</th><th></th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table>';
    }

    function renderExaBalance(balance) {
      if (!balance || balance.configured !== true) {
        return '<div class="balance-empty"><div class="balance-state">未配置</div>' +
          '<p class="balance-hint">未配置 Exa 余额查询。设置 <code>EXA_DASHBOARD_COOKIE</code> 或 <code>EXA_SERVICE_KEY</code>。</p></div>';
      }
      if (!balance.ok) {
        return '<div class="balance-empty"><div class="balance-state bad">读取失败</div>' +
          '<p class="balance-hint bad">余额读取失败：' + esc(balance.error || '未知错误') + '</p></div>';
      }
      var amount = usd(balance.creditsUsd);
      var expiring = Array.isArray(balance.expiringCredits) ? balance.expiringCredits : [];
      var expiringHtml = expiring.length > 0
        ? '<div class="expiring"><span class="cal" aria-hidden="true">&#9679;</span><span>到期：' +
          esc(expiring.map(expiringText).join('；')) + '</span></div>'
        : '';
      return '<div class="label">Team balance</div>' +
        '<div class="amount"><span class="cur">$</span>' + esc(amount.slice(1)) + '</div>' +
        '<div class="source"><span class="dot"></span>' + esc(sourceLabel(balance.source)) + '</div>' +
        '<p class="sr-only">余额 ' + esc(amount) + '</p>' + expiringHtml;
    }

    function getEl(id) {
      return typeof document !== 'undefined' && document.getElementById ? document.getElementById(id) : null;
    }

    function setText(id, value) {
      var el = getEl(id);
      if (el) el.textContent = value;
    }

    function setProgress(id, value, total, tone, label) {
      var el = getEl(id);
      if (!el) return;
      var width = 0;
      if (isNum(value) && isNum(total) && total > 0) {
        width = Math.min(100, Math.max(0, value / total * 100));
      }
      el.className = 'progress ' + (tone || '');
      el.setAttribute('aria-label', label || '');
      el.innerHTML = '<span style="width:' + width.toFixed(1) + '%"></span>';
    }

    function updateHealth(data) {
      var keys = Array.isArray(data.keys) ? data.keys : [];
      var error = keys.some(function (key) { return key.usage && key.usage.ok === false; });
      var cooling = keys.some(function (key) { return key.coolingDown === true; });
      var pill = getEl('healthPill');
      var label = getEl('healthText');
      if (!pill || !label) return;
      if (error) {
        pill.className = 'pill bad';
        label.textContent = 'Degraded';
      } else if (cooling) {
        pill.className = 'pill warn';
        label.textContent = 'Cooling';
      } else {
        pill.className = 'pill live';
        label.textContent = 'Healthy';
      }
    }

    function renderKpis(data) {
      var keys = Array.isArray(data.keys) ? data.keys : [];
      var total = keys.length;
      var available = 0;
      for (var i = 0; i < keys.length; i += 1) {
        if (!keys[i].coolingDown) available += 1;
      }
      setText('poolValue', total > 0 ? available + ' / ' + total : '—');
      setText('poolUnit', total > 0 ? 'keys healthy' : '未配置 Key');

      var aggregate = accountUsage(keys);
      if (aggregate) {
        var used = isNum(aggregate.consumed) ? aggregate.consumed : 0;
        var included = isNum(aggregate.included) ? aggregate.included : null;
        setProgress('poolProgress', used, included, progressTone(used, included, false), '账号聚合用量');
        setText('poolUsage', (included === null ? num(used) : num(used) + ' / ' + num(included)) + ' units · account-level');
        setText('poolReset', aggregate.reset !== '—' ? '· 重置 ' + aggregate.reset : aggregate.plan ? '· ' + aggregate.plan : '');
      } else if (total > 0) {
        setProgress('poolProgress', 1, 1, 'red', '用量查询失败');
        setText('poolUsage', '用量查询失败 · account-level');
        setText('poolReset', '');
      } else {
        setProgress('poolProgress', 0, 1, '', '无 Key');
        setText('poolUsage', '未配置 Browserless Key');
        setText('poolReset', '');
      }

      var exa = data.exa || {};
      var balance = exa.balance;
      var dot = getEl('exaBalanceDot');
      if (!balance || balance.configured !== true) {
        setText('exaBalanceValue', '—');
        setText('exaBalanceUnit', '未配置');
        setText('exaBalanceSource', 'EXA_DASHBOARD_COOKIE / EXA_SERVICE_KEY');
        if (dot) dot.className = 'dot small dim';
      } else if (!balance.ok) {
        setText('exaBalanceValue', '—');
        setText('exaBalanceUnit', '读取失败');
        setText('exaBalanceSource', '查看 Exa 余额卡错误');
        if (dot) dot.className = 'dot small bad';
      } else {
        setText('exaBalanceValue', usd(balance.creditsUsd));
        setText('exaBalanceUnit', 'credits');
        setText('exaBalanceSource', sourceLabel(balance.source));
        if (dot) dot.className = 'dot small';
      }

      var exaKeys = Array.isArray(exa.keys) ? exa.keys : [];
      var attempts = 0;
      var successes = 0;
      var failures = 0;
      exaKeys.forEach(function (key) {
        var stats = key.stats || {};
        if (isNum(stats.attempts)) attempts += stats.attempts;
        if (isNum(stats.successes)) successes += stats.successes;
        if (isNum(stats.failures)) failures += stats.failures;
      });
      if (exa.configured !== true || attempts === 0) {
        setText('exaReqValue', '—');
        setText('exaReqUnit', exa.configured === true ? '尚无请求' : '未配置');
        setText('exaReqRate', '尚无请求');
        setText('exaReqFailures', '');
        setProgress('exaReqProgress', 0, 1, '', '无请求');
      } else {
        var rate = successes / attempts;
        setText('exaReqValue', num(attempts));
        setText('exaReqUnit', 'this process');
        setText('exaReqRate', pctText(rate * 100) + ' success');
        setText('exaReqFailures', '· ' + num(failures) + ' failures');
        setProgress('exaReqProgress', successes, attempts, rateTone(rate), 'Exa 成功率');
      }
    }

    var lastGeneratedAt = null;
    var hasLoaded = false;

    function relativeTime(timestamp) {
      if (!isNum(timestamp)) return 'UPDATED —';
      var diff = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
      if (diff < 2) return 'UPDATED JUST NOW';
      if (diff < 60) return 'UPDATED ' + diff + 's AGO';
      var minutes = Math.floor(diff / 60);
      if (minutes < 60) return 'UPDATED ' + minutes + 'm AGO';
      return 'UPDATED ' + Math.floor(minutes / 60) + 'h AGO';
    }

    function updateTimeLabels() {
      var el = getEl('pageUpdated');
      if (el) el.textContent = relativeTime(lastGeneratedAt);
    }

    function applyData(data) {
      if (!data || typeof data !== 'object') throw new Error('响应格式不正确');
      detailStore = {};
      renderKpis(data);
      var keys = Array.isArray(data.keys) ? data.keys : [];
      var browserlessBody = getEl('browserlessBody');
      if (browserlessBody) browserlessBody.innerHTML = renderBrowserlessTable(keys);
      setText('browserlessCount', keys.length + ' keys · usage API');
      var exa = data.exa || { configured: false, keys: [] };
      var balanceCard = getEl('balanceCard');
      if (balanceCard) balanceCard.innerHTML = renderExaBalance(exa.balance);
      var exaBody = getEl('exaBody');
      if (exaBody) exaBody.innerHTML = renderExaTable(exa);
      var exaKeys = Array.isArray(exa.keys) ? exa.keys : [];
      setText('exaCount', exa.configured === true ? exaKeys.length + ' keys · team balance' : '未配置');
      updateHealth(data);
      var generated = Date.parse(data.generatedAt);
      lastGeneratedAt = isNum(generated) ? generated : Date.now();
      updateTimeLabels();
      hasLoaded = true;
    }

    function showBanner(message, kind) {
      var el = getEl('errorBanner');
      if (!el) return;
      if (!message) {
        el.hidden = true;
        el.textContent = '';
        el.className = 'banner';
        return;
      }
      el.textContent = message;
      el.className = 'banner' + (kind === 'warn' ? ' warn' : '');
      el.hidden = false;
    }

    var toastTimer = 0;
    function showToast(text) {
      var el = getEl('toast');
      if (!el) return;
      el.textContent = text;
      el.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1800);
    }

    function getToken() {
      try { return new URLSearchParams(location.search).get('token'); } catch (error) { return null; }
    }

    function showTokenCard() {
      var card = getEl('tokenCard');
      if (card) card.hidden = false;
      var input = getEl('tokenInput');
      if (input) { try { input.focus(); } catch (error) { /* ignore */ } }
    }

    function hideTokenCard() {
      var card = getEl('tokenCard');
      if (card) card.hidden = true;
    }

    function setTokenError(text) {
      var el = getEl('tokenError');
      if (!el) return;
      el.hidden = !text;
      el.textContent = text || '';
    }

    var refreshing = false;
    var seconds = 30;

    function updateCountdown() {
      var el = getEl('refreshLabel');
      if (el) el.textContent = seconds + 's';
    }

    function tick() {
      if (!refreshing) {
        seconds = seconds <= 1 ? 30 : seconds - 1;
        updateCountdown();
      }
      updateTimeLabels();
    }

    function setHealth(kind, text) {
      var pill = getEl('healthPill');
      if (pill) pill.className = 'pill ' + kind;
      setText('healthText', text);
    }

    async function refresh() {
      if (refreshing) return;
      var token = getToken();
      if (!token) {
        showTokenCard();
        showBanner('缺少 ?token=… 参数。请输入代理 Token 后打开面板。', 'warn');
        setHealth('bad', '未授权');
        return;
      }
      refreshing = true;
      var button = getEl('refreshBtn');
      if (button) button.classList.add('spinning');
      try {
        var response = await fetch('/api/usage?token=' + encodeURIComponent(token), { cache: 'no-store' });
        if (!response.ok) {
          var text = await response.text();
          throw new Error('HTTP ' + response.status + ' · ' + text.slice(0, 120));
        }
        var data = await response.json();
        applyData(data);
        showBanner('', '');
        hideTokenCard();
        setTokenError('');
      } catch (error) {
        var message = error && error.message ? error.message : String(error);
        showBanner('加载失败：' + message);
        if (!hasLoaded) {
          var browserless = getEl('browserlessBody');
          if (browserless) browserless.innerHTML = '<div class="loading-state">无法加载用量，请检查 Token 或网络。</div>';
          var exa = getEl('exaBody');
          if (exa) exa.innerHTML = '<div class="loading-state">无法加载 Exa，请检查 Token 或网络。</div>';
          setHealth('bad', '加载失败');
        }
      } finally {
        refreshing = false;
        if (button) button.classList.remove('spinning');
        seconds = 30;
        updateCountdown();
      }
    }

    function applyTheme(theme) {
      if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.dataset.theme = theme;
      }
    }

    function toggleTheme() {
      var current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      var next = current === 'light' ? 'dark' : 'light';
      applyTheme(next);
      try { localStorage.setItem('lb-theme', next); } catch (error) { /* ignore */ }
    }

    function boot() {
      var tokenCard = getEl('tokenCard');
      if (!tokenCard) return;

      try {
        var saved = localStorage.getItem('lb-theme');
        if (saved === 'light' || saved === 'dark') applyTheme(saved);
      } catch (error) { /* ignore */ }

      var themeBtn = getEl('themeBtn');
      if (themeBtn) themeBtn.addEventListener('click', toggleTheme);

      var tokenBtn = getEl('tokenBtn');
      if (tokenBtn) {
        tokenBtn.addEventListener('click', function () {
          var card = getEl('tokenCard');
          if (card && card.hidden) showTokenCard();
          else hideTokenCard();
        });
      }

      var refreshBtn = getEl('refreshBtn');
      if (refreshBtn) {
        refreshBtn.addEventListener('click', function () {
          seconds = 30;
          refresh();
        });
      }

      var form = getEl('tokenForm');
      if (form) {
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          var input = getEl('tokenInput');
          var value = input && input.value ? input.value.trim() : '';
          if (!value) {
            setTokenError('请输入 Token。');
            return;
          }
          var path = location.pathname || '/ui';
          location.href = path + '?token=' + encodeURIComponent(value);
        });
      }

      document.addEventListener('click', function (event) {
        var target = event.target;
        if (!target || !target.closest) return;
        var button = target.closest('[data-copy-kind]');
        if (!button) return;
        var key = button.getAttribute('data-copy-kind') + '-' + button.getAttribute('data-copy-id');
        var payload = detailStore[key];
        if (!payload) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(payload).then(
            function () { showToast('JSON 已复制'); },
            function () { showToast('复制失败'); }
          );
        } else {
          showToast('当前浏览器不支持复制');
        }
      });

      if (!getToken()) {
        showTokenCard();
        showBanner('缺少 ?token=… 参数。请输入代理 Token 后打开面板。', 'warn');
        setHealth('bad', '未授权');
      } else {
        hideTokenCard();
        refresh();
      }

      setInterval(tick, 1000);
      setInterval(function () { refresh(); }, 30000);
    }

    var LBUI = {
      esc: esc,
      usd: usd,
      num: num,
      pctText: pctText,
      usageSummary: usageSummary,
      accountUsage: accountUsage,
      progressTone: progressTone,
      progressBar: progressBar,
      rateTone: rateTone,
      statusPill: statusPill,
      statusCodeBadge: statusCodeBadge,
      browserlessStatus: browserlessStatus,
      exaStatus: exaStatus,
      renderBrowserlessTable: renderBrowserlessTable,
      renderExaTable: renderExaTable,
      renderExaBalance: renderExaBalance,
      relativeTime: relativeTime,
    };

    if (typeof globalThis !== 'undefined') globalThis.LBUI = LBUI;
    if (typeof document !== 'undefined') boot();
  })();
`;

export function renderUsagePage(options = {}) {
  const exaConfigured = Boolean(options.exaConfigured);
  const initialBalance = balanceBlock(options.balance);
  return `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Browserless Key Balancer</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<div class="app">
  <header class="topbar">
    <div class="brand">
      <div class="mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <rect x="4" y="4" width="16" height="4" rx="1.5"></rect>
          <rect x="4" y="11" width="11" height="4" rx="1.5"></rect>
          <rect x="4" y="18" width="7" height="2" rx="1"></rect>
        </svg>
      </div>
      <div class="brand-text">
        <span class="brand-name">Browserless Key Balancer</span>
        <span class="brand-sub">Browserless + Exa · key pool monitor</span>
      </div>
    </div>
    <span class="pill live" id="healthPill"><span class="dot"></span><span id="healthText">Healthy</span></span>
    <div class="spacer"></div>
    <div class="controls">
      <button class="ghost-btn" id="refreshBtn" type="button" title="立即刷新">
        <span class="spinner" aria-hidden="true"></span><span id="refreshLabel">30s</span>
      </button>
      <button class="icon-btn" id="themeBtn" type="button" title="切换深浅色" aria-label="切换深浅色主题">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
          <path d="M20 13.2A8 8 0 1 1 10.8 4 6.2 6.2 0 0 0 20 13.2Z"></path>
        </svg>
      </button>
      <button class="ghost-btn" id="tokenBtn" type="button" title="重新输入 Token">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
          <circle cx="8" cy="15" r="3.2"></circle><path d="M10.4 12.6 19 4m-4.8 3.2 2.4 2.4"></path>
        </svg>
        <span>Token</span>
      </button>
    </div>
  </header>

  <main>
    <div id="errorBanner" class="banner" role="alert" aria-live="assertive" hidden></div>

    <section class="token-card card" id="tokenCard" aria-labelledby="tokenTitle" hidden>
      <h4 id="tokenTitle">需要代理 Token</h4>
      <p>面板通过 <code>?token=</code> 访问。输入 Token 后打开，不会写入浏览器存储。</p>
      <form id="tokenForm" class="token-row" autocomplete="off">
        <label class="sr-only" for="tokenInput">代理 Token</label>
        <input class="token-input" id="tokenInput" name="token" type="password" placeholder="粘贴代理 Token" autocomplete="off" spellcheck="false">
        <button class="ghost-btn primary" type="submit">打开</button>
      </form>
      <p class="token-error" id="tokenError" hidden></p>
    </section>
    <script>if (!new URLSearchParams(location.search).get('token')) document.getElementById('tokenCard').hidden = false;<\/script>

    <div class="page-head">
      <div>
        <div class="eyebrow">OBSERVABILITY / KEY POOL</div>
        <h2>Browserless Key Balancer</h2>
        <p class="sub">Key health, account-level quota, and Exa balance in one view. Refreshes every 30 seconds.</p>
      </div>
      <span class="updated mono" id="pageUpdated">LOADING</span>
    </div>

    <section class="kpi-grid" aria-label="概览">
      <div class="card kpi">
        <div class="kpi-label"><span class="glyph" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M4 12h10M4 17h6"></path></svg>
        </span>Browserless pool</div>
        <div class="kpi-value"><strong id="poolValue">—</strong><span id="poolUnit">keys</span></div>
        <div class="progress" id="poolProgress" aria-label="账号聚合用量"><span style="width:0%"></span></div>
        <div class="kpi-foot"><span class="mono" id="poolUsage">—</span><span id="poolReset"></span></div>
      </div>
      <div class="card kpi">
        <div class="kpi-label"><span class="glyph" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"></circle><path d="M12 7v5l3 2"></path></svg>
        </span>Exa balance</div>
        <div class="kpi-value"><strong id="exaBalanceValue">—</strong><span id="exaBalanceUnit">credits</span></div>
        <div class="kpi-foot"><span class="dot small" id="exaBalanceDot"></span><span id="exaBalanceSource">—</span></div>
      </div>
      <div class="card kpi">
        <div class="kpi-label"><span class="glyph" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 19V9m5 10V5m5 14V7m5 16v-4"></path></svg>
        </span>Exa requests</div>
        <div class="kpi-value"><strong id="exaReqValue">—</strong><span id="exaReqUnit">this process</span></div>
        <div class="progress" id="exaReqProgress" aria-label="Exa 成功率"><span style="width:0%"></span></div>
        <div class="kpi-foot"><span class="mono" id="exaReqRate">尚无请求</span><span id="exaReqFailures"></span></div>
      </div>
    </section>

    <section class="section" aria-labelledby="browserlessTitle">
      <div class="section-head">
        <h3 id="browserlessTitle">Browserless keys</h3>
        <span class="count" id="browserlessCount">—</span>
        <span class="right mono">account-level</span>
      </div>
      <div class="table-wrap">
        <div id="browserlessBody" class="loading-state">正在加载用量…</div>
      </div>
    </section>

    <section class="section" aria-labelledby="exaTitle">
      <div class="section-head">
        <h3 id="exaTitle">Exa</h3>
        <span class="count" id="exaCount">—</span>
        <span class="right mono">team balance</span>
      </div>
      <div class="exa-grid">
        <div class="card balance-card" id="balanceCard">${initialBalance}</div>
        <div class="table-wrap compact">
          <div id="exaBody" class="loading-state">${exaConfigured ? '正在加载 Exa…' : '未配置 Exa Key（设置 EXA_KEYS）'}</div>
        </div>
      </div>
      <p class="note" id="exaNote">Exa 无公开用量接口，计数为代理进程内统计，重启清零；Vercel 多实例各自统计。余额来自 Team Management / Billing 会话，可能滞后最多 5 分钟；不是每个 Key 独立余额。</p>
    </section>

    <div class="footer">
      <span>Browserless + Exa key balancer</span>
      <span class="grow"></span>
      <span class="mono">GET /api/usage</span>
      <span>·</span>
      <span>auto refresh 30s</span>
    </div>
  </main>
</div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script>${PAGE_SCRIPT}<\/script>
</body>
</html>`;
}
