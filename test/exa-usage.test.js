import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../docker/server.js';

const PROXY_TOKEN = 'exa_usage_proxy_token';
const EXA_KEYS = ['exa_usage_key_one', 'exa_usage_key_two'];

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function request(port, { method = 'GET', path, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        statusCode: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString(),
      }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function configFor(overrides = {}) {
  return {
    browserlessUrl: new URL('http://127.0.0.1:1'),
    exaUrl: new URL('http://127.0.0.1:1'),
    keys: ['browserless_usage_key'],
    exaKeys: EXA_KEYS,
    proxyAuthToken: PROXY_TOKEN,
    maxRetries: 1,
    exaMaxRetries: 1,
    cooldownMs: 60_000,
    exaCooldownMs: 60_000,
    upstreamTimeoutMs: 2_000,
    exaUpstreamTimeoutMs: 2_000,
    maxRequestBodyBytes: 4_096,
    usageApiUrl: new URL('http://127.0.0.1:1/v1/account/usage'),
    usageTimeoutMs: 1_000,
    usageCacheMs: 0,
    ...overrides,
  };
}

async function startProxy(t, config) {
  const proxy = createServer(config, { warn() {}, error() {} });
  const port = await listen(proxy);
  t.after(() => proxy.close());
  return port;
}

test('keeps /healthz Browserless shape unchanged when Exa is not configured', async (t) => {
  const port = await startProxy(t, configFor({
    keys: ['browserless_usage_key'],
    exaKeys: [],
  }));

  const health = await request(port, { path: `/healthz?token=${PROXY_TOKEN}` });
  assert.equal(health.statusCode, 200);
  const payload = JSON.parse(health.body);
  assert.deepEqual(payload, {
    ok: true,
    keys: [{ id: 0, coolingDown: false, cooldownRemainingMs: 0 }],
  });
});

test('adds an Exa partition to /healthz when Exa is configured', async (t) => {
  const port = await startProxy(t, configFor());

  const health = await request(port, { path: `/healthz?token=${PROXY_TOKEN}` });
  assert.equal(health.statusCode, 200);
  const payload = JSON.parse(health.body);
  assert.deepEqual(payload.keys, [{ id: 0, coolingDown: false, cooldownRemainingMs: 0 }]);
  assert.deepEqual(payload.exa, {
    configured: true,
    keys: [
      { id: 0, coolingDown: false, cooldownRemainingMs: 0 },
      { id: 1, coolingDown: false, cooldownRemainingMs: 0 },
    ],
  });
});

test('reports Exa process-local stats in /usage without leaking full keys', async (t) => {
  const seenExaKeys = [];
  const exaUpstream = http.createServer((request, response) => {
    const key = request.headers['x-api-key'];
    seenExaKeys.push(key);
    if (key === EXA_KEYS[0]) {
      response.writeHead(429, { 'content-type': 'application/json' });
      response.end('{"error":"rate limited"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"results":["ok"]}');
  });
  const exaPort = await listen(exaUpstream);
  t.after(() => exaUpstream.close());

  const usageUpstream = http.createServer((req, response) => {
    const token = new URL(req.url, 'http://usage.stub').searchParams.get('token');
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ units: { consumed: 3, total: 10 }, token }));
  });
  const usagePort = await listen(usageUpstream);
  t.after(() => usageUpstream.close());

  const port = await startProxy(t, configFor({
    exaUrl: new URL(`http://127.0.0.1:${exaPort}`),
    usageApiUrl: new URL(`http://127.0.0.1:${usagePort}/v1/account/usage`),
  }));

  const search = await request(port, {
    method: 'POST',
    path: `/exa/search?token=${PROXY_TOKEN}`,
    headers: { 'content-type': 'application/json' },
    body: '{"query":"stub"}',
  });
  assert.equal(search.statusCode, 200);
  assert.deepEqual(seenExaKeys, [EXA_KEYS[0], EXA_KEYS[1]]);

  const usage = await request(port, { path: `/usage?token=${PROXY_TOKEN}` });
  assert.equal(usage.statusCode, 200);
  const data = JSON.parse(usage.body);

  assert.equal(data.keys.length, 1);
  assert.equal(data.keys[0].usage.ok, true);
  assert.equal('token' in data.keys[0].usage.json, false);

  assert.equal(data.exa.configured, true);
  assert.equal(data.exa.keys.length, 2);
  assert.match(data.exa.keys[0].masked, /\*\*\*\*/);
  assert.match(data.exa.keys[1].masked, /\*\*\*\*/);
  assert.ok(!usage.body.includes(EXA_KEYS[0]), 'full Exa key must not leak');
  assert.ok(!usage.body.includes(EXA_KEYS[1]), 'full Exa key must not leak');

  const first = data.exa.keys[0];
  assert.equal(first.coolingDown, true);
  assert.ok(first.cooldownRemainingMs > 0 && first.cooldownRemainingMs <= 60_000);
  assert.deepEqual(first.stats, {
    attempts: 1,
    successes: 0,
    failures: 1,
    lastStatusCode: 429,
    lastError: 'HTTP 429',
    lastUsedAt: first.stats.lastUsedAt,
    lastFailureAt: first.stats.lastFailureAt,
  });
  assert.equal(typeof first.stats.lastUsedAt, 'number');
  assert.equal(typeof first.stats.lastFailureAt, 'number');

  const second = data.exa.keys[1];
  assert.equal(second.coolingDown, false);
  assert.deepEqual(second.stats, {
    attempts: 1,
    successes: 1,
    failures: 0,
    lastStatusCode: 200,
    lastError: null,
    lastUsedAt: second.stats.lastUsedAt,
    lastFailureAt: null,
  });
  assert.equal(typeof second.stats.lastUsedAt, 'number');
});

test('reports Exa as unconfigured in /usage when no Exa keys are set', async (t) => {
  const port = await startProxy(t, configFor({
    exaKeys: [],
    usageApiUrl: new URL('http://127.0.0.1:1/v1/account/usage'),
  }));

  const usage = await request(port, { path: `/usage?token=${PROXY_TOKEN}` });
  assert.equal(usage.statusCode, 200);
  const data = JSON.parse(usage.body);
  assert.deepEqual(data.exa, { configured: false, keys: [] });
});

test('serves /usage when only Exa keys are configured', async (t) => {
  const port = await startProxy(t, configFor({
    keys: [],
    exaKeys: EXA_KEYS,
  }));

  const usage = await request(port, { path: `/api/usage?token=${PROXY_TOKEN}` });
  assert.equal(usage.statusCode, 200);
  const data = JSON.parse(usage.body);
  assert.deepEqual(data.keys, []);
  assert.equal(data.exa.configured, true);
  assert.equal(data.exa.keys.length, 2);
  assert.match(data.exa.keys[0].masked, /\*\*\*\*/);
});

test('renders an Exa section and the process-local stats disclaimer in /ui', async (t) => {
  const port = await startProxy(t, configFor());

  const ui = await request(port, { path: `/ui?token=${PROXY_TOKEN}` });
  assert.equal(ui.statusCode, 200);
  assert.match(ui.body, /Browserless Key Balancer/);
  assert.match(ui.body, /Exa/);
  assert.match(ui.body, /Exa 无公开用量接口，计数为代理进程内统计，重启清零；Vercel 多实例各自统计/);
});

function startStubServer(t, handler) {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push({ url: request.url, headers: request.headers });
    request.on('error', () => {});
    request.resume();
    handler(request, response);
  });
  return listen(server).then((port) => {
    t.after(() => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    }));
    return { origin: `http://127.0.0.1:${port}`, requests };
  });
}

function jsonStub(response, statusCode, payload) {
  response.writeHead(statusCode, { 'content-type': 'application/json' });
  response.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
}

function balanceSettings(origin, overrides = {}) {
  return {
    exaDashboardCookie: 'fake_dashboard_cookie_value',
    exaServiceKey: '',
    exaBalanceTimeoutMs: 2_000,
    exaBalanceCacheMs: 0,
    exaDashboardCreditsUrl: new URL(`${origin}/dashboard/get-credits`),
    exaTeamCreditsUrl: new URL(`${origin}/team-management/credits`),
    ...overrides,
  };
}

test('reports dashboard balance in /usage with an isolated Cookie header', async (t) => {
  const stub = await startStubServer(t, (request, response) => {
    if (request.url.startsWith('/v1/account/usage')) {
      const token = new URL(request.url, 'http://usage.stub').searchParams.get('token');
      jsonStub(response, 200, { units: { consumed: 5, total: 100 }, token });
    } else if (request.url === '/dashboard/get-credits') {
      jsonStub(response, 200, {
        orbCreditsInCents: 1191.7,
        orbInvoiceDebt: 0,
        expiringCredits: [{ amountUsd: 1000, expiresAt: '2027-01-01T00:00:00.000Z' }],
      });
    } else {
      jsonStub(response, 404, { error: 'unexpected path' });
    }
  });

  const port = await startProxy(t, configFor({
    usageApiUrl: new URL(`${stub.origin}/v1/account/usage`),
    usageTimeoutMs: 1_000,
    usageCacheMs: 0,
    ...balanceSettings(stub.origin),
  }));

  const usage = await request(port, { path: `/usage?token=${PROXY_TOKEN}` });
  assert.equal(usage.statusCode, 200);
  const data = JSON.parse(usage.body);

  assert.equal(data.keys.length, 1);
  assert.equal(data.keys[0].usage.ok, true);
  assert.equal(data.keys[0].usage.json.units.consumed, 5);
  assert.equal(data.exa.configured, true);
  assert.equal(data.exa.keys.length, 2);
  assert.deepEqual(data.exa.keys[0].stats, {
    attempts: 0,
    successes: 0,
    failures: 0,
    lastStatusCode: null,
    lastError: null,
    lastUsedAt: null,
    lastFailureAt: null,
  });

  const balance = data.exa.balance;
  assert.deepEqual(Object.keys(balance).sort(), [
    'configured',
    'creditsUsd',
    'error',
    'expiringCredits',
    'fetchedAt',
    'generatedAt',
    'ok',
    'source',
  ]);
  assert.equal(balance.configured, true);
  assert.equal(balance.ok, true);
  assert.equal(balance.source, 'dashboard');
  assert.equal(balance.creditsUsd, (1191.7 - 0) / 100);
  assert.deepEqual(balance.expiringCredits, [
    { amountUsd: 1000, expiresAt: '2027-01-01T00:00:00.000Z' },
  ]);
  assert.equal(balance.generatedAt, null);
  assert.equal(balance.error, null);
  assert.equal(typeof balance.fetchedAt, 'string');
  assert.ok(!usage.body.includes('fake_dashboard_cookie_value'), 'cookie must not leak');

  const dashboardRequest = stub.requests.find((entry) => entry.url === '/dashboard/get-credits');
  assert.equal(dashboardRequest.headers.cookie, 'fake_dashboard_cookie_value');
  assert.equal(dashboardRequest.headers['x-api-key'], undefined);
  assert.equal(dashboardRequest.headers.accept, 'application/json');
});

test('falls back to team management in /usage when dashboard fails', async (t) => {
  const stub = await startStubServer(t, (request, response) => {
    if (request.url.startsWith('/v1/account/usage')) {
      const token = new URL(request.url, 'http://usage.stub').searchParams.get('token');
      jsonStub(response, 200, { units: { consumed: 1, total: 10 }, token });
    } else if (request.url === '/dashboard/get-credits') {
      jsonStub(response, 500, { error: 'dashboard unavailable' });
    } else if (request.url === '/team-management/credits') {
      jsonStub(response, 200, {
        credits_usd: 21.5,
        expiring_credits: [{ amount_usd: 500, expires_at: '2028-01-01T00:00:00.000Z' }],
        metadata: { generated_at: '2026-12-06T01:02:03.000Z' },
      });
    } else {
      jsonStub(response, 404, { error: 'unexpected path' });
    }
  });

  const port = await startProxy(t, configFor({
    usageApiUrl: new URL(`${stub.origin}/v1/account/usage`),
    usageTimeoutMs: 1_000,
    usageCacheMs: 0,
    ...balanceSettings(stub.origin, { exaServiceKey: 'fake_service_key_value' }),
  }));

  const usage = await request(port, { path: `/usage?token=${PROXY_TOKEN}` });
  assert.equal(usage.statusCode, 200);
  const data = JSON.parse(usage.body);
  assert.equal(data.exa.balance.ok, true);
  assert.equal(data.exa.balance.source, 'team-management');
  assert.equal(data.exa.balance.creditsUsd, 21.5);
  assert.deepEqual(data.exa.balance.expiringCredits, [
    { amountUsd: 500, expiresAt: '2028-01-01T00:00:00.000Z' },
  ]);
  assert.equal(data.exa.balance.generatedAt, '2026-12-06T01:02:03.000Z');
  assert.ok(!usage.body.includes('fake_service_key_value'), 'service key must not leak');
  assert.ok(!usage.body.includes('fake_dashboard_cookie_value'), 'cookie must not leak');

  const dashboardRequest = stub.requests.find((entry) => entry.url === '/dashboard/get-credits');
  const teamRequest = stub.requests.find((entry) => entry.url === '/team-management/credits');
  assert.equal(dashboardRequest.headers.cookie, 'fake_dashboard_cookie_value');
  assert.equal(dashboardRequest.headers['x-api-key'], undefined);
  assert.equal(teamRequest.headers['x-api-key'], 'fake_service_key_value');
  assert.equal(teamRequest.headers.cookie, undefined);
});

test('keeps /usage at 200 with Browserless and Exa data when both balance sources fail', async (t) => {
  const exaUpstream = http.createServer((request, response) => {
    jsonStub(response, 200, { results: ['ok'] });
  });
  const exaPort = await listen(exaUpstream);
  t.after(() => new Promise((resolve) => {
    exaUpstream.closeAllConnections?.();
    exaUpstream.close(() => resolve());
  }));

  const stub = await startStubServer(t, (request, response) => {
    if (request.url.startsWith('/v1/account/usage')) {
      const token = new URL(request.url, 'http://usage.stub').searchParams.get('token');
      jsonStub(response, 200, { units: { consumed: 2, total: 10 }, token });
    } else if (request.url === '/dashboard/get-credits') {
      jsonStub(response, 500, { error: 'dashboard unavailable' });
    } else if (request.url === '/team-management/credits') {
      jsonStub(response, 404, { error: 'no billing account' });
    } else {
      jsonStub(response, 404, { error: 'unexpected path' });
    }
  });

  const port = await startProxy(t, configFor({
    exaUrl: new URL(`http://127.0.0.1:${exaPort}`),
    usageApiUrl: new URL(`${stub.origin}/v1/account/usage`),
    usageTimeoutMs: 1_000,
    usageCacheMs: 0,
    ...balanceSettings(stub.origin, { exaServiceKey: 'fake_service_key_value' }),
  }));

  const search = await request(port, {
    method: 'POST',
    path: `/exa/search?token=${PROXY_TOKEN}`,
    headers: { 'content-type': 'application/json' },
    body: '{"query":"stub"}',
  });
  assert.equal(search.statusCode, 200);

  const usage = await request(port, { path: `/usage?token=${PROXY_TOKEN}` });
  assert.equal(usage.statusCode, 200);
  const data = JSON.parse(usage.body);

  assert.equal(data.keys.length, 1);
  assert.equal(data.keys[0].usage.ok, true);
  assert.equal(data.keys[0].usage.json.units.consumed, 2);
  assert.equal(data.exa.configured, true);
  assert.equal(data.exa.keys.length, 2);
  assert.equal(data.exa.keys[0].stats.attempts, 1);
  assert.equal(data.exa.keys[0].stats.successes, 1);
  assert.equal(data.exa.keys[0].stats.failures, 0);

  assert.equal(data.exa.balance.ok, false);
  assert.equal(data.exa.balance.source, null);
  assert.equal(data.exa.balance.creditsUsd, null);
  assert.equal(data.exa.balance.error, 'dashboard: HTTP 500; team-management: HTTP 404');
  assert.ok(!usage.body.includes('fake_service_key_value'), 'service key must not leak');
  assert.ok(!usage.body.includes('fake_dashboard_cookie_value'), 'cookie must not leak');
});

test('reports an unconfigured balance in /usage without contacting any balance host', async (t) => {
  const port = await startProxy(t, configFor({ keys: [] }));

  const usage = await request(port, { path: `/usage?token=${PROXY_TOKEN}` });
  assert.equal(usage.statusCode, 200);
  const data = JSON.parse(usage.body);
  assert.deepEqual(data.keys, []);
  assert.equal(data.exa.configured, true);
  assert.equal(data.exa.balance.configured, false);
  assert.equal(data.exa.balance.ok, false);
  assert.equal(data.exa.balance.source, null);
  assert.equal(data.exa.balance.creditsUsd, null);
  assert.deepEqual(data.exa.balance.expiringCredits, []);
  assert.equal(data.exa.balance.generatedAt, null);
  assert.equal(data.exa.balance.error, null);
  assert.equal(typeof data.exa.balance.fetchedAt, 'string');
});

test('renders the balance, source, and expiry in /ui', async (t) => {
  const stub = await startStubServer(t, (request, response) => {
    if (request.url === '/dashboard/get-credits') {
      jsonStub(response, 200, {
        orbCreditsInCents: 1191.7,
        orbInvoiceDebt: 0,
        expiringCredits: [{ amountUsd: 10, expiresAt: '2027-01-01T00:00:00.000Z' }],
      });
    } else {
      jsonStub(response, 404, { error: 'unexpected path' });
    }
  });

  const port = await startProxy(t, configFor({ keys: [], ...balanceSettings(stub.origin) }));

  const ui = await request(port, { path: `/ui?token=${PROXY_TOKEN}` });
  assert.equal(ui.statusCode, 200);
  assert.match(ui.body, /余额 \$11\.92/);
  assert.match(ui.body, /Dashboard 会话/);
  assert.match(ui.body, /到期：\$10\.00 @ 2027-01-01/);
  assert.match(ui.body, /余额来自 Team Management \/ Billing 会话，可能滞后最多 5 分钟；不是每个 Key 独立余额/);
  assert.ok(!ui.body.includes('fake_dashboard_cookie_value'), 'cookie must not leak');
});
