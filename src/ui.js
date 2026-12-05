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

function balanceBlock(balance) {
  if (!balance || balance.configured !== true) {
    return '<p class="note">未配置 Exa 余额查询。设置 <code>EXA_DASHBOARD_COOKIE</code> 或 <code>EXA_SERVICE_KEY</code>。</p>';
  }
  if (!balance.ok) {
    return '<p class="bad">余额读取失败：' + escapeHtml(balance.error || '未知错误') + '</p>';
  }

  const source = balance.source === 'dashboard'
    ? 'Dashboard 会话'
    : balance.source === 'team-management' ? 'Team Management API' : '未知来源';
  const parts = [
    '<p class="ok">余额 ' + escapeHtml(formatUsd(balance.creditsUsd)) + ' · 来源：' + escapeHtml(source) + '</p>',
  ];
  const expiring = Array.isArray(balance.expiringCredits) ? balance.expiringCredits : [];
  if (expiring.length > 0) {
    parts.push('<p class="note">到期：' + escapeHtml(expiring.map(formatExpiring).join('；')) + '</p>');
  }
  return parts.join('');
}

export function renderUsagePage(options = {}) {
  const exaConfigured = Boolean(options.exaConfigured);
  const initialBalance = balanceBlock(options.balance);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Browserless Key Balancer</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 24px; max-width: 1100px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  #meta { color: #888; font-size: 13px; margin: 0 0 16px; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  th, td { border: 1px solid #ddd; padding: 6px 10px; text-align: left; vertical-align: top; }
  th { background: rgba(128,128,128,.12); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  details > summary { cursor: pointer; color: #3b82f6; }
  details table { margin-top: 6px; }
  pre { white-space: pre-wrap; word-break: break-all; font-size: 11px; background: rgba(128,128,128,.08); padding: 8px; border-radius: 6px; }
  .ok { color: #16a34a; }
  .bad { color: #dc2626; }
  .note { font-size: 12px; color: #888; margin-top: 16px; }
</style>
</head>
<body>
  <h1>Browserless Key Balancer</h1>
  <p id="meta">Loading…</p>
  <div id="keys"></div>
  <p class="note">用量来自 Browserless 账号级 Usage API（默认 <code>api.browserless.io/v1/account/usage</code>）。同一账号下的多个 Key 会显示相同的用量。</p>
  <h2>Exa</h2>
  <p class="note">Exa 无公开用量接口，计数为代理进程内统计，重启清零；Vercel 多实例各自统计。余额来自 Team Management / Billing 会话，可能滞后最多 5 分钟；不是每个 Key 独立余额。</p>
  <div id="exa">${initialBalance}${exaConfigured ? '' : '<p class="note">未配置 Exa。设置 <code>EXA_KEYS</code> 后会出现 Exa Key 分区。</p>'}</div>
  <script>
    const token = new URLSearchParams(location.search).get('token');
    if (!token) {
      document.getElementById('meta').textContent = '缺少 ?token=… 参数，请带上代理 Token 访问。';
    } else {
      async function refresh() {
        try {
          const res = await fetch('/api/usage?token=' + encodeURIComponent(token), { cache: 'no-store' });
          if (!res.ok) {
            const text = await res.text();
            throw new Error(res.status + ' ' + text.slice(0, 120));
          }
          render(await res.json());
        } catch (err) {
          document.getElementById('meta').textContent = '加载失败：' + err.message;
        }
      }

      function esc(value) {
        return String(value).replace(/[&<>"']/g, (c) => (
          { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
        ));
      }

      function usd(value) {
        return Number.isFinite(value) ? '$' + value.toFixed(2) : '$—';
      }

      function expiringText(item) {
        const amount = item && Number.isFinite(item.amountUsd) ? '$' + item.amountUsd.toFixed(2) : '$—';
        const expires = item && typeof item.expiresAt === 'string' && item.expiresAt
          ? item.expiresAt.slice(0, 10)
          : '—';
        return amount + ' @ ' + expires;
      }

      function balanceBlock(balance) {
        if (!balance || balance.configured !== true) {
          return '<p class="note">未配置 Exa 余额查询。设置 <code>EXA_DASHBOARD_COOKIE</code> 或 <code>EXA_SERVICE_KEY</code>。</p>';
        }
        if (!balance.ok) {
          return '<p class="bad">余额读取失败：' + esc(balance.error || '未知错误') + '</p>';
        }
        const source = balance.source === 'dashboard'
          ? 'Dashboard 会话'
          : balance.source === 'team-management' ? 'Team Management API' : '未知来源';
        let html = '<p class="ok">余额 ' + esc(usd(balance.creditsUsd)) + ' · 来源：' + esc(source) + '</p>';
        const expiring = Array.isArray(balance.expiringCredits) ? balance.expiringCredits : [];
        if (expiring.length > 0) {
          html += '<p class="note">到期：' + esc(expiring.map(expiringText).join('；')) + '</p>';
        }
        return html;
      }

      function usageFields(json) {
        return Object.entries(json).map(([name, value]) =>
          '<tr><td>' + esc(name) + '</td><td>' + esc(typeof value === 'object' ? JSON.stringify(value) : value) + '</td></tr>'
        ).join('');
      }

      function render(data) {
        document.getElementById('meta').textContent =
          '更新于 ' + new Date(data.generatedAt).toLocaleString() + ' · 每 30 秒自动刷新';
        const rows = data.keys.map((k) => {
          const u = k.usage || {};
          const status = u.ok
            ? '<span class="ok">正常</span>'
            : '<span class="bad">' + esc(u.error || '未知') + '</span>';
          const cooldown = k.coolingDown
            ? '冷却中 ' + Math.ceil((k.cooldownRemainingMs || 0) / 1000) + 's'
            : '正常';
          const fields = u.ok && u.json ? usageFields(u.json) : '';
          return '<tr>' +
            '<td>#' + k.id + '</td>' +
            '<td><code>' + esc(k.masked) + '</code></td>' +
            '<td>' + cooldown + '</td>' +
            '<td>' + status + '</td>' +
            '<td><details><summary>详情</summary><table>' + fields + '</table>' +
            (u.raw ? '<pre>' + esc(u.raw) + '</pre>' : '') + '</details></td>' +
            '</tr>';
        }).join('');
        document.getElementById('keys').innerHTML =
          '<table><thead><tr><th>#</th><th>Key</th><th>状态</th><th>用量查询</th><th>详情</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table>';

        const exa = data.exa || { configured: false, keys: [] };
        const exaBox = document.getElementById('exa');
        if (!exa.configured) {
          exaBox.innerHTML = balanceBlock(exa.balance) +
            '<p class="note">未配置 Exa。设置 <code>EXA_KEYS</code> 后会出现 Exa Key 分区。</p>';
        } else {
          const exaRows = exa.keys.map((k) => {
            const s = k.stats || {};
            const cooldown = k.coolingDown
              ? '冷却中 ' + Math.ceil((k.cooldownRemainingMs || 0) / 1000) + 's'
              : '正常';
            const lastStatus = s.lastStatusCode == null ? '-' : s.lastStatusCode;
            const lastError = s.lastError ? esc(s.lastError) : '-';
            return '<tr>' +
              '<td>#' + k.id + '</td>' +
              '<td><code>' + esc(k.masked) + '</code></td>' +
              '<td>' + cooldown + '</td>' +
              '<td>' + (s.attempts || 0) + '</td>' +
              '<td>' + (s.successes || 0) + '</td>' +
              '<td>' + (s.failures || 0) + '</td>' +
              '<td>' + lastStatus + '</td>' +
              '<td>' + lastError + '</td>' +
              '</tr>';
          }).join('');
          exaBox.innerHTML = balanceBlock(exa.balance) +
            '<table><thead><tr><th>#</th><th>Key</th><th>状态</th><th>尝试</th><th>成功</th><th>失败</th><th>最后状态</th><th>最后错误</th></tr></thead>' +
            '<tbody>' + exaRows + '</tbody></table>';
        }
      }

      refresh();
      setInterval(refresh, 30000);
    }
  <\/script>
</body>
</html>`;
}
