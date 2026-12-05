import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchExaBalance } from '../src/exa-balance.js';
import { buildUsagePayload } from '../src/usage.js';
import { KeyPool } from '../src/scheduler.js';

const FAKE_COOKIE = 'exa_dashboard_session=fake-balance-cookie';
const FAKE_SERVICE_KEY = 'fake_exa_service_key_balance';

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'content-type': 'application/json' });
  response.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
}

async function startStub(t, handler) {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push({ url: request.url, headers: request.headers });
    request.on('error', () => {});
    request.resume();
    handler(request, response);
  });
  const port = await listen(server);
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  }));
  return { origin: `http://127.0.0.1:${port}`, requests };
}

function balanceConfig(stub, overrides = {}) {
  return {
    exaDashboardCookie: FAKE_COOKIE,
    exaServiceKey: '',
    exaBalanceTimeoutMs: 2_000,
    exaBalanceCacheMs: 0,
    exaDashboardCreditsUrl: new URL(`${stub.origin}/dashboard/get-credits`),
    exaTeamCreditsUrl: new URL(`${stub.origin}/team-management/credits`),
    ...overrides,
  };
}

test('reads dashboard credits with isolated Cookie header and normalizes expiring credits', async (t) => {
  const stub = await startStub(t, (request, response) => {
    if (request.url === '/dashboard/get-credits') {
      sendJson(response, 200, {
        orbCreditsInCents: 1191.7,
        orbInvoiceDebt: 0,
        expiringCredits: [
          { amountUsd: 1000, expiresAt: '2027-01-01T00:00:00.000Z' },
          { amount_usd: 500, expires_at: '2028-01-01T00:00:00.000Z' },
          { amount: 250, expiresAt: '2027-06-01T00:00:00.000Z' },
          { balanceCents: 1000, expiresAt: '2027-09-01T00:00:00.000Z' },
          { amountUsd: 'not-a-number', expiresAt: '2027-02-01T00:00:00.000Z' },
          { amountUsd: 1 },
          { expiresAt: '2027-03-01T00:00:00.000Z' },
          null,
        ],
      });
    } else {
      sendJson(response, 404, { error: 'unexpected dashboard path' });
    }
  });

  const result = await fetchExaBalance(balanceConfig(stub));

  assert.equal(stub.requests.length, 1);
  const dashboardRequest = stub.requests[0];
  assert.equal(dashboardRequest.url, '/dashboard/get-credits');
  assert.equal(dashboardRequest.headers.cookie, FAKE_COOKIE);
  assert.equal(dashboardRequest.headers['x-api-key'], undefined);
  assert.equal(dashboardRequest.headers.accept, 'application/json');

  assert.equal(result.configured, true);
  assert.equal(result.ok, true);
  assert.equal(result.source, 'dashboard');
  assert.equal(result.creditsUsd, (1191.7 - 0) / 100);
  assert.deepEqual(result.expiringCredits, [
    { amountUsd: 1000, expiresAt: '2027-01-01T00:00:00.000Z' },
    { amountUsd: 500, expiresAt: '2028-01-01T00:00:00.000Z' },
    { amountUsd: 250, expiresAt: '2027-06-01T00:00:00.000Z' },
    { amountUsd: 10, expiresAt: '2027-09-01T00:00:00.000Z' },
  ]);
  assert.equal(result.generatedAt, null);
  assert.equal(result.error, null);
  assert.equal(typeof result.fetchedAt, 'string');
  assert.ok(!Number.isNaN(Date.parse(result.fetchedAt)));
  assert.ok(!JSON.stringify(result).includes(FAKE_COOKIE));
});

test('falls back to team management after dashboard failure without mixing credentials', async (t) => {
  const stub = await startStub(t, (request, response) => {
    if (request.url === '/dashboard/get-credits') {
      sendJson(response, 500, { error: `dashboard rejected ${FAKE_COOKIE}` });
    } else if (request.url === '/team-management/credits') {
      sendJson(response, 200, {
        credits_usd: 42.5,
        expiring_credits: [{ amount_usd: 1000, expires_at: '2027-01-01T00:00:00.000Z' }],
        metadata: { generated_at: '2026-12-06T00:00:00.000Z' },
      });
    } else {
      sendJson(response, 404, { error: 'unexpected path' });
    }
  });

  const result = await fetchExaBalance(balanceConfig(stub, { exaServiceKey: FAKE_SERVICE_KEY }));

  assert.equal(stub.requests.length, 2);
  const dashboardRequest = stub.requests.find((entry) => entry.url === '/dashboard/get-credits');
  const teamRequest = stub.requests.find((entry) => entry.url === '/team-management/credits');
  assert.equal(dashboardRequest.headers.cookie, FAKE_COOKIE);
  assert.equal(dashboardRequest.headers['x-api-key'], undefined);
  assert.equal(teamRequest.headers['x-api-key'], FAKE_SERVICE_KEY);
  assert.equal(teamRequest.headers.cookie, undefined);
  assert.equal(teamRequest.headers.accept, 'application/json');

  assert.equal(result.configured, true);
  assert.equal(result.ok, true);
  assert.equal(result.source, 'team-management');
  assert.equal(result.creditsUsd, 42.5);
  assert.deepEqual(result.expiringCredits, [
    { amountUsd: 1000, expiresAt: '2027-01-01T00:00:00.000Z' },
  ]);
  assert.equal(result.generatedAt, '2026-12-06T00:00:00.000Z');
  assert.equal(result.error, null);
  assert.ok(!JSON.stringify(result).includes(FAKE_COOKIE));
  assert.ok(!JSON.stringify(result).includes(FAKE_SERVICE_KEY));
});

test('uses team management directly when only the service key is configured', async (t) => {
  const stub = await startStub(t, (request, response) => {
    if (request.url === '/team-management/credits') {
      sendJson(response, 200, { credits_usd: 3.25, expiring_credits: [] });
    } else {
      sendJson(response, 500, { error: 'dashboard must not be called' });
    }
  });

  const result = await fetchExaBalance(balanceConfig(stub, {
    exaDashboardCookie: '',
    exaServiceKey: FAKE_SERVICE_KEY,
  }));

  assert.equal(stub.requests.length, 1);
  assert.equal(stub.requests[0].url, '/team-management/credits');
  assert.equal(stub.requests[0].headers['x-api-key'], FAKE_SERVICE_KEY);
  assert.equal(stub.requests[0].headers.cookie, undefined);
  assert.equal(result.ok, true);
  assert.equal(result.source, 'team-management');
  assert.equal(result.creditsUsd, 3.25);
});

test('reports not configured without making any request', async () => {
  const result = await fetchExaBalance({
    exaDashboardCookie: '   ',
    exaServiceKey: '',
    exaDashboardCreditsUrl: new URL('http://127.0.0.1:1/dashboard'),
    exaTeamCreditsUrl: new URL('http://127.0.0.1:1/team'),
    exaBalanceTimeoutMs: 1_000,
    exaBalanceCacheMs: 0,
  });

  assert.equal(result.configured, false);
  assert.equal(result.ok, false);
  assert.equal(result.source, null);
  assert.equal(result.creditsUsd, null);
  assert.deepEqual(result.expiringCredits, []);
  assert.equal(result.generatedAt, null);
  assert.equal(result.error, null);
  assert.equal(typeof result.fetchedAt, 'string');
});

test('reports both failures with sanitized source labels only', async (t) => {
  const stub = await startStub(t, (request, response) => {
    if (request.url === '/dashboard/get-credits') {
      sendJson(response, 401, { error: `invalid cookie ${FAKE_COOKIE}` });
    } else if (request.url === '/team-management/credits') {
      sendJson(response, 404, { error: `no billing account for ${FAKE_SERVICE_KEY}` });
    } else {
      sendJson(response, 500, { error: 'unexpected path' });
    }
  });

  const result = await fetchExaBalance(balanceConfig(stub, { exaServiceKey: FAKE_SERVICE_KEY }));

  assert.equal(stub.requests.length, 2);
  assert.equal(result.configured, true);
  assert.equal(result.ok, false);
  assert.equal(result.source, null);
  assert.equal(result.creditsUsd, null);
  assert.deepEqual(result.expiringCredits, []);
  assert.equal(result.generatedAt, null);
  assert.equal(result.error, 'dashboard: HTTP 401; team-management: HTTP 404');
  assert.ok(!result.error.includes(FAKE_COOKIE));
  assert.ok(!result.error.includes(FAKE_SERVICE_KEY));
});

test('falls back to team management after invalid dashboard JSON', async (t) => {
  const stub = await startStub(t, (request, response) => {
    if (request.url === '/dashboard/get-credits') {
      sendJson(response, 200, 'not json');
    } else if (request.url === '/team-management/credits') {
      sendJson(response, 200, { credits_usd: 9.99 });
    } else {
      sendJson(response, 404, { error: 'unexpected path' });
    }
  });

  const result = await fetchExaBalance(balanceConfig(stub, { exaServiceKey: FAKE_SERVICE_KEY }));
  assert.equal(result.ok, true);
  assert.equal(result.source, 'team-management');
  assert.equal(result.creditsUsd, 9.99);
});

test('times out dashboard requests and cleans up the abort timer', async (t) => {
  const stub = await startStub(t, () => {
    // Intentionally never respond.
  });

  const started = Date.now();
  const result = await fetchExaBalance(balanceConfig(stub, { exaBalanceTimeoutMs: 40 }));
  const elapsed = Date.now() - started;

  assert.equal(stub.requests.length, 1);
  assert.equal(result.configured, true);
  assert.equal(result.ok, false);
  assert.equal(result.source, null);
  assert.equal(result.error, 'dashboard: timeout');
  assert.ok(elapsed < 1_000, `timeout took ${elapsed}ms`);
});

test('shares one in-flight promise for concurrent calls and caches success', async (t) => {
  const stub = await startStub(t, (request, response) => {
    if (request.url === '/dashboard/get-credits') {
      setTimeout(() => sendJson(response, 200, { orbCreditsInCents: 1200, orbInvoiceDebt: 0 }), 25);
    } else {
      sendJson(response, 404, { error: 'unexpected path' });
    }
  });
  const config = balanceConfig(stub, { exaBalanceCacheMs: 60_000 });

  const [first, second] = await Promise.all([fetchExaBalance(config), fetchExaBalance(config)]);
  assert.equal(stub.requests.length, 1);
  assert.equal(first, second);

  const third = await fetchExaBalance(config);
  assert.equal(stub.requests.length, 1);
  assert.equal(third, first);
  assert.equal(third.creditsUsd, 12);
});

test('makes a fresh request every time when the cache is disabled', async (t) => {
  const stub = await startStub(t, (request, response) => {
    sendJson(response, 200, { orbCreditsInCents: 100, orbInvoiceDebt: 0 });
  });
  const config = balanceConfig(stub, { exaBalanceCacheMs: 0 });

  await fetchExaBalance(config);
  await fetchExaBalance(config);
  assert.equal(stub.requests.length, 2);
});

test('caches failures for the short failure window', async (t) => {
  const stub = await startStub(t, (request, response) => {
    sendJson(response, 503, { error: 'upstream unavailable' });
  });
  const config = balanceConfig(stub, { exaBalanceCacheMs: 60_000 });

  const first = await fetchExaBalance(config);
  const second = await fetchExaBalance(config);
  assert.equal(first.ok, false);
  assert.equal(second.ok, false);
  assert.equal(first.error, 'dashboard: HTTP 503');
  assert.equal(stub.requests.length, 1);
});

test('buildUsagePayload keeps Browserless keys and attaches the unified balance shape', async (t) => {
  const stub = await startStub(t, (request, response) => {
    if (request.url.startsWith('/v1/account/usage')) {
      const token = new URL(request.url, 'http://usage.stub').searchParams.get('token');
      sendJson(response, 200, { units: { consumed: 5, total: 100 }, token });
    } else if (request.url === '/dashboard/get-credits') {
      sendJson(response, 200, { orbCreditsInCents: 1200, orbInvoiceDebt: 0, expiringCredits: [] });
    } else {
      sendJson(response, 404, { error: 'unexpected path' });
    }
  });

  const config = balanceConfig(stub, {
    usageApiUrl: new URL(`${stub.origin}/v1/account/usage`),
    usageTimeoutMs: 1_000,
    usageCacheMs: 0,
  });
  const browserlessPool = new KeyPool(['browserless_usage_key_fake'], 60_000);
  const exaPool = new KeyPool(['exa_usage_key_fake_one', 'exa_usage_key_fake_two'], 60_000, 'Exa');

  const payload = await buildUsagePayload({ browserlessPool, exaPool, config });

  assert.deepEqual(Object.keys(payload).sort(), ['exa', 'generatedAt', 'keys']);
  assert.equal(typeof payload.generatedAt, 'string');
  assert.equal(payload.keys.length, 1);
  assert.deepEqual(
    Object.keys(payload.keys[0]).sort(),
    ['cooldownRemainingMs', 'coolingDown', 'id', 'masked', 'usage'],
  );
  assert.equal(payload.keys[0].usage.ok, true);
  assert.equal(payload.keys[0].usage.json.units.consumed, 5);
  assert.equal('token' in payload.keys[0].usage.json, false);

  assert.equal(payload.exa.configured, true);
  assert.equal(payload.exa.keys.length, 2);
  assert.equal(payload.exa.keys[0].id, 0);
  assert.deepEqual(payload.exa.keys[0].stats, {
    attempts: 0,
    successes: 0,
    failures: 0,
    lastStatusCode: null,
    lastError: null,
    lastUsedAt: null,
    lastFailureAt: null,
  });

  assert.equal(payload.exa.balance.configured, true);
  assert.equal(payload.exa.balance.ok, true);
  assert.equal(payload.exa.balance.source, 'dashboard');
  assert.equal(payload.exa.balance.creditsUsd, 12);
  assert.deepEqual(payload.exa.balance.expiringCredits, []);
  assert.equal(payload.exa.balance.generatedAt, null);
  assert.equal(typeof payload.exa.balance.fetchedAt, 'string');
  assert.equal(payload.exa.balance.error, null);
});
