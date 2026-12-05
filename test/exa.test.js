import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../docker/server.js';
import { loadConfig } from '../src/config.js';

const PROXY_TOKEN = 'exa_test_proxy_token';
const EXA_KEYS = ['exa_fake_key_one', 'exa_fake_key_two'];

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

function collectBody(request) {
  return new Promise((resolve) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString()));
  });
}

function proxyConfig(overrides = {}) {
  return {
    browserlessUrl: new URL('http://127.0.0.1:1'),
    exaUrl: new URL('http://127.0.0.1:1'),
    keys: [],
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

function openUpgrade(port, path) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let data = '';
    socket.setTimeout(2_000, () => {
      socket.destroy();
      reject(new Error('upgrade response timed out'));
    });
    socket.on('connect', () => {
      socket.write([
        `GET ${path} HTTP/1.1`,
        'Host: localhost',
        'Connection: Upgrade',
        'Upgrade: websocket',
        'Sec-WebSocket-Version: 13',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        '',
        '',
      ].join('\r\n'));
    });
    socket.on('data', (chunk) => {
      data += chunk.toString();
      if (data.includes('\r\n\r\n')) {
        socket.destroy();
        resolve(data);
      }
    });
    socket.on('error', reject);
  });
}

test('injects the selected Exa key and strips client auth headers', async (t) => {
  const seen = {};
  const upstream = http.createServer(async (request, response) => {
    seen.method = request.method;
    seen.pathname = new URL(request.url, 'http://exa.stub').pathname;
    seen.search = new URL(request.url, 'http://exa.stub').search;
    seen.apiKey = request.headers['x-api-key'];
    seen.authorization = request.headers.authorization;
    seen.body = await collectBody(request);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"results":[]}');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => upstream.close());

  const port = await startProxy(t, proxyConfig({
    exaUrl: new URL(`http://127.0.0.1:${upstreamPort}`),
  }));

  const result = await request(port, {
    method: 'POST',
    path: `/exa/search?token=${PROXY_TOKEN}&numResults=5`,
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer client_side_secret',
      'x-api-key': 'client_side_key',
    },
    body: JSON.stringify({ query: 'stub query', type: 'auto', contents: { text: true } }),
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body, '{"results":[]}');
  assert.equal(seen.method, 'POST');
  assert.equal(seen.pathname, '/search');
  assert.equal(seen.apiKey, EXA_KEYS[0]);
  assert.equal(seen.authorization, undefined);
  assert.equal(new URLSearchParams(seen.search).has('token'), false);
  assert.equal(new URLSearchParams(seen.search).get('numResults'), '5');
  assert.equal(seen.body, JSON.stringify({ query: 'stub query', type: 'auto', contents: { text: true } }));
});

test('switches Exa keys after a 429 response', async (t) => {
  const seenKeys = [];
  const upstream = http.createServer((request, response) => {
    const key = request.headers['x-api-key'];
    seenKeys.push(key);
    if (key === EXA_KEYS[0]) {
      response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' });
      response.end('{"error":"rate limited"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"results":["ok"]}');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => upstream.close());

  const port = await startProxy(t, proxyConfig({
    exaUrl: new URL(`http://127.0.0.1:${upstreamPort}`),
  }));

  const result = await request(port, {
    method: 'POST',
    path: `/exa/search?token=${PROXY_TOKEN}`,
    headers: { 'content-type': 'application/json' },
    body: '{"query":"stub"}',
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body, '{"results":["ok"]}');
  assert.deepEqual(seenKeys, [EXA_KEYS[0], EXA_KEYS[1]]);

  const health = await request(port, { path: `/healthz?token=${PROXY_TOKEN}` });
  assert.equal(health.statusCode, 200);
  const payload = JSON.parse(health.body);
  assert.deepEqual(payload.keys, []);
  assert.equal(payload.exa.configured, true);
  assert.equal(payload.exa.keys.length, 2);
  assert.equal(payload.exa.keys[0].id, 0);
  assert.equal(payload.exa.keys[0].coolingDown, true);
  assert.ok(payload.exa.keys[0].cooldownRemainingMs > 0);
  assert.ok(payload.exa.keys[0].cooldownRemainingMs <= 60_000);
  assert.deepEqual(payload.exa.keys[1], { id: 1, coolingDown: false, cooldownRemainingMs: 0 });
});

for (const statusCode of [401, 402, 403]) {
  test(`switches Exa keys after a ${statusCode} response`, async (t) => {
    const seenKeys = [];
    const upstream = http.createServer((request, response) => {
      const key = request.headers['x-api-key'];
      seenKeys.push(key);
      if (key === EXA_KEYS[0]) {
        response.writeHead(statusCode, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: `status_${statusCode}` }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"results":["ok"]}');
    });
    const upstreamPort = await listen(upstream);
    t.after(() => upstream.close());

    const port = await startProxy(t, proxyConfig({
      exaUrl: new URL(`http://127.0.0.1:${upstreamPort}`),
    }));

    const result = await request(port, {
      method: 'POST',
      path: `/exa/search?token=${PROXY_TOKEN}`,
      headers: { 'content-type': 'application/json' },
      body: '{"query":"stub"}',
    });

    assert.equal(result.statusCode, 200);
    assert.deepEqual(seenKeys, [EXA_KEYS[0], EXA_KEYS[1]]);
  });
}

test('does not retry Exa 400 errors and preserves the response', async (t) => {
  let attempts = 0;
  const upstream = http.createServer((request, response) => {
    attempts += 1;
    response.writeHead(400, { 'content-type': 'application/json' });
    response.end('{"error":"bad query"}');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => upstream.close());

  const port = await startProxy(t, proxyConfig({
    exaUrl: new URL(`http://127.0.0.1:${upstreamPort}`),
    exaKeys: [EXA_KEYS[0]],
  }));

  const result = await request(port, {
    method: 'POST',
    path: `/exa/search?token=${PROXY_TOKEN}`,
    headers: { 'content-type': 'application/json' },
    body: '{"query":"stub"}',
  });

  assert.equal(result.statusCode, 400);
  assert.equal(result.body, '{"error":"bad query"}');
  assert.equal(attempts, 1);
});

test('passes Exa 410 responses through unchanged without retrying', async (t) => {
  let attempts = 0;
  const upstream = http.createServer((request, response) => {
    attempts += 1;
    response.writeHead(410, { 'content-type': 'application/json' });
    response.end('{"error":"research endpoints are retired"}');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => upstream.close());

  const port = await startProxy(t, proxyConfig({
    exaUrl: new URL(`http://127.0.0.1:${upstreamPort}`),
    exaKeys: [EXA_KEYS[0]],
  }));

  const result = await request(port, {
    method: 'POST',
    path: `/exa/research/foo?token=${PROXY_TOKEN}`,
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });

  assert.equal(result.statusCode, 410);
  assert.equal(result.body, '{"error":"research endpoints are retired"}');
  assert.equal(attempts, 1);
});

test('returns 404 JSON for /exa without a subpath', async (t) => {
  const port = await startProxy(t, proxyConfig());
  const result = await request(port, { path: `/exa?token=${PROXY_TOKEN}` });

  assert.equal(result.statusCode, 404);
  assert.match(result.headers['content-type'], /application\/json/);
  const payload = JSON.parse(result.body);
  assert.match(payload.error, /\/exa\/search/);
});

test('forwards /browserless/<rest> to the Browserless upstream', async (t) => {
  const seen = {};
  const upstream = http.createServer(async (request, response) => {
    seen.pathname = new URL(request.url, 'http://browserless.stub').pathname;
    seen.token = new URL(request.url, 'http://browserless.stub').searchParams.get('token');
    seen.foo = new URL(request.url, 'http://browserless.stub').searchParams.get('foo');
    seen.body = await collectBody(request);
    response.end('browserless ok');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => upstream.close());

  const port = await startProxy(t, proxyConfig({
    keys: ['browserless_fake_key'],
    exaKeys: [],
    browserlessUrl: new URL(`http://127.0.0.1:${upstreamPort}`),
  }));

  const result = await request(port, {
    method: 'POST',
    path: `/browserless/scrape?token=${PROXY_TOKEN}&foo=bar`,
    headers: { 'content-type': 'application/json' },
    body: '{"url":"https://example.com"}',
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body, 'browserless ok');
  assert.equal(seen.pathname, '/scrape');
  assert.equal(seen.token, 'browserless_fake_key');
  assert.equal(seen.foo, 'bar');
  assert.equal(seen.body, '{"url":"https://example.com"}');
});

test('keeps legacy Browserless paths working without a prefix', async (t) => {
  const seen = {};
  const upstream = http.createServer(async (request, response) => {
    seen.pathname = new URL(request.url, 'http://browserless.stub').pathname;
    seen.token = new URL(request.url, 'http://browserless.stub').searchParams.get('token');
    seen.body = await collectBody(request);
    response.end('legacy ok');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => upstream.close());

  const port = await startProxy(t, proxyConfig({
    keys: ['browserless_fake_key'],
    exaKeys: [],
    browserlessUrl: new URL(`http://127.0.0.1:${upstreamPort}`),
  }));

  const result = await request(port, {
    method: 'POST',
    path: `/content?token=${PROXY_TOKEN}`,
    headers: { 'content-type': 'application/json' },
    body: '{"url":"https://example.com"}',
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body, 'legacy ok');
  assert.equal(seen.pathname, '/content');
  assert.equal(seen.token, 'browserless_fake_key');
  assert.equal(seen.body, '{"url":"https://example.com"}');
});

test('starts from EXA_KEYS only and serves Exa through the loaded config', async (t) => {
  const upstream = http.createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"results":["only-exa"]}');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => upstream.close());

  const config = loadConfig({
    EXA_KEYS: EXA_KEYS.join(','),
    EXA_URL: `http://127.0.0.1:${upstreamPort}`,
    PROXY_AUTH_TOKEN: PROXY_TOKEN,
    EXA_MAX_RETRIES: '0',
    EXA_COOLDOWN_SECONDS: '5',
    EXA_UPSTREAM_TIMEOUT_SECONDS: '2',
  });
  const port = await startProxy(t, config);

  const health = await request(port, { path: `/healthz?token=${PROXY_TOKEN}` });
  assert.equal(health.statusCode, 200);
  const payload = JSON.parse(health.body);
  assert.deepEqual(payload.keys, []);
  assert.equal(payload.exa.configured, true);
  assert.equal(payload.exa.keys.length, 2);

  const result = await request(port, {
    method: 'POST',
    path: `/exa/search?token=${PROXY_TOKEN}`,
    headers: { 'content-type': 'application/json' },
    body: '{"query":"stub"}',
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body, '{"results":["only-exa"]}');
});

test('returns the last Exa upstream response after exhausting retries', async (t) => {
  const seenKeys = [];
  const upstream = http.createServer((request, response) => {
    seenKeys.push(request.headers['x-api-key']);
    response.writeHead(429, { 'content-type': 'application/json' });
    response.end('{"error":"all busy"}');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => upstream.close());

  const port = await startProxy(t, proxyConfig({
    exaUrl: new URL(`http://127.0.0.1:${upstreamPort}`),
    keys: [],
    exaMaxRetries: 1,
  }));

  const result = await request(port, {
    method: 'POST',
    path: `/exa/search?token=${PROXY_TOKEN}`,
    headers: { 'content-type': 'application/json' },
    body: '{"query":"stub"}',
  });

  assert.equal(result.statusCode, 429);
  assert.equal(result.body, '{"error":"all busy"}');
  assert.deepEqual(seenKeys, [EXA_KEYS[0], EXA_KEYS[1]]);
});

test('rejects Exa WebSocket upgrades with 501', async (t) => {
  const port = await startProxy(t, proxyConfig());
  const response = await openUpgrade(port, `/exa/search?token=${PROXY_TOKEN}`);

  assert.match(response, /^HTTP\/1\.1 501 Not Implemented/);
});

test('passes through Exa streaming responses without retrying', async (t) => {
  const upstream = http.createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    response.write('event: answer\ndata: first\n\n');
    response.end('event: done\ndata: end\n\n');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => upstream.close());

  const port = await startProxy(t, proxyConfig({
    exaUrl: new URL(`http://127.0.0.1:${upstreamPort}`),
    exaKeys: [EXA_KEYS[0]],
  }));

  const result = await request(port, {
    method: 'POST',
    path: `/exa/answer?token=${PROXY_TOKEN}`,
    headers: { 'content-type': 'application/json' },
    body: '{"query":"stub","stream":true}',
  });

  assert.equal(result.statusCode, 200);
  assert.match(result.headers['content-type'], /text\/event-stream/);
  assert.equal(result.body, 'event: answer\ndata: first\n\nevent: done\ndata: end\n\n');
});
