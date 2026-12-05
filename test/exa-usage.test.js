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
