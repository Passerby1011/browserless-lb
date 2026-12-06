import test from 'node:test';
import assert from 'node:assert/strict';
import { renderUsagePage } from '../src/ui.js';

const EXA_NOTE = 'Exa 无公开用量接口，计数为代理进程内统计，重启清零；Vercel 多实例各自统计';

test('renders the Linear-style shell, theme control and KPI surfaces', () => {
  const html = renderUsagePage({});
  assert.equal(typeof html, 'string');
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /Browserless Key Balancer/);
  assert.match(html, /data-theme="dark"/);
  assert.match(html, /id="themeBtn"/);
  assert.match(html, /id="poolValue"/);
  assert.match(html, /id="exaBalanceValue"/);
  assert.match(html, /id="exaReqValue"/);
});

test('keeps the token gate and its no-token reveal script', () => {
  const html = renderUsagePage({});
  assert.match(html, /id="tokenCard"/);
  assert.match(html, /id="tokenForm"/);
  assert.match(html, /id="tokenInput"/);
  assert.match(html, /document\.getElementById\('tokenCard'\)\.hidden = false/);
});

test('keeps the exact Exa disclaimer', () => {
  const html = renderUsagePage({});
  assert.match(html, new RegExp(EXA_NOTE));
});

test('shows independent empty states for unconfigured Exa balance and keys', () => {
  const html = renderUsagePage({ exaConfigured: false, balance: { configured: false } });
  assert.match(html, /未配置 Exa 余额查询/);
  assert.match(html, /未配置 Exa Key/);
});

test('renders a configured dashboard balance with source and expiring credit', () => {
  const html = renderUsagePage({
    balance: {
      configured: true,
      ok: true,
      source: 'dashboard',
      creditsUsd: 11.92,
      expiringCredits: [{ amountUsd: 10, expiresAt: '2027-01-01T00:00:00Z' }],
    },
  });
  assert.match(html, /Team balance/);
  assert.match(html, /\$11\.92/);
  assert.match(html, /Dashboard 会话/);
  assert.match(html, /\$10\.00 @ 2027-01-01/);
});

test('renders a team-management balance and an unknown source label', () => {
  assert.match(
    renderUsagePage({
      balance: { configured: true, ok: true, source: 'team-management', creditsUsd: 5 },
    }),
    /Team Management API/,
  );
  assert.match(
    renderUsagePage({
      balance: { configured: true, ok: true, source: 'other', creditsUsd: 5 },
    }),
    /未知来源/,
  );
});

test('escapes balance error HTML instead of injecting it', () => {
  const html = renderUsagePage({
    balance: {
      configured: true,
      ok: false,
      error: '<img src=x onerror=alert(1)>',
    },
  });
  assert.match(html, /读取失败/);
  assert.match(html, /&lt;img src=x/);
  assert.doesNotMatch(html, /<img src=x/);
});

test('switches the Exa table empty state by configuration', () => {
  assert.match(renderUsagePage({ exaConfigured: true }), /正在加载 Exa/);
  assert.match(renderUsagePage({ exaConfigured: false }), /未配置 Exa Key/);
});
