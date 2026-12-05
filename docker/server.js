import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../src/config.js';
import { KeyPool } from '../src/scheduler.js';
import { forwardHttp, forwardWebSocket, readBody, resolveRoute } from '../src/proxy.js';
import { isAuthorized, sendUnauthorized, unauthorizedSocket } from '../src/auth.js';
import { fetchUsageForKeys, maskKey } from '../src/usage.js';
import { renderUsagePage } from '../src/ui.js';

function usageDefaults(config) {
  return {
    url: config.usageApiUrl ?? new URL('https://api.browserless.io/v1/account/usage'),
    timeoutMs: config.usageTimeoutMs ?? 10_000,
    cacheMs: config.usageCacheMs ?? 30_000,
  };
}

function sendJson(response, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': body.length,
  });
  response.end(body);
}

function sendHtml(response, html) {
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(html),
  });
  response.end(html);
}

function exaUsagePayload(exaPool) {
  if (!exaPool) return { configured: false, keys: [] };
  return {
    configured: true,
    keys: exaPool.statusWithStats().map((entry) => ({
      id: entry.id,
      masked: maskKey(exaPool.keys[entry.id].value),
      coolingDown: entry.coolingDown,
      cooldownRemainingMs: entry.cooldownRemainingMs,
      stats: entry.stats,
    })),
  };
}

async function usagePayload(browserlessPool, exaPool, config) {
  const results = await fetchUsageForKeys(
    browserlessPool ? browserlessPool.keys : [],
    usageDefaults(config),
  );
  return {
    generatedAt: new Date().toISOString(),
    keys: browserlessPool
      ? browserlessPool.keys.map((key, index) => ({
        id: key.id,
        masked: maskKey(key.value),
        coolingDown: key.cooldownUntil > Date.now(),
        cooldownRemainingMs: Math.max(0, key.cooldownUntil - Date.now()),
        usage: results[index] ?? { ok: false, error: 'no result' },
      }))
      : [],
    exa: exaUsagePayload(exaPool),
  };
}

export function createServer(config, logger = console) {
  const browserlessPool = config.keys.length > 0
    ? new KeyPool(config.keys, config.cooldownMs)
    : null;
  const exaKeys = config.exaKeys ?? [];
  const exaPool = exaKeys.length > 0
    ? new KeyPool(exaKeys, config.exaCooldownMs ?? config.cooldownMs, 'Exa')
    : null;

  const server = http.createServer(async (request, response) => {
    if (!isAuthorized(request.url, config.proxyAuthToken)) {
      sendUnauthorized(response);
      return;
    }

    const requestPath = new URL(request.url || '/', 'http://browserless-lb.local').pathname;
    if (requestPath === '/healthz' && request.method === 'GET') {
      const payload = { ok: true, keys: browserlessPool ? browserlessPool.status() : [] };
      if (exaPool) payload.exa = { configured: true, keys: exaPool.status() };
      sendJson(response, 200, payload);
      return;
    }

    if ((requestPath === '/ui' || requestPath === '/') && request.method === 'GET') {
      sendHtml(response, renderUsagePage({ exaConfigured: Boolean(exaPool) }));
      return;
    }

    if ((requestPath === '/api/usage' || requestPath === '/usage') && request.method === 'GET') {
      try {
        sendJson(response, 200, await usagePayload(browserlessPool, exaPool, config));
      } catch (error) {
        sendJson(response, error.statusCode ?? 502, { error: error.message });
      }
      return;
    }

    const route = resolveRoute(request.url);
    const pool = route.service === 'exa' ? exaPool : browserlessPool;

    try {
      const body = await readBody(request, config.maxRequestBodyBytes);
      await forwardHttp({ request, response, body, pool, config, logger, route });
    } catch (error) {
      if (!response.headersSent) {
        const statusCode = error.statusCode ?? 400;
        sendJson(response, statusCode, { error: error.message });
      } else {
        response.destroy(error);
      }
    }
  });

  server.on('upgrade', (request, socket, head) => {
    if (!isAuthorized(request.url, config.proxyAuthToken)) {
      unauthorizedSocket(socket);
      return;
    }

    const route = resolveRoute(request.url);
    forwardWebSocket({
      request,
      socket,
      head,
      pool: route.service === 'exa' ? null : browserlessPool,
      config,
      logger,
      route,
    }).catch((error) => {
      logger.error?.(error);
      socket.destroy();
    });
  });

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const config = loadConfig();
    const server = createServer(config);
    server.listen(config.port, () => {
      console.log(`Browserless key balancer listening on :${config.port}`);
      console.log(`Upstream: ${config.browserlessUrl.origin}; keys: ${config.keys.length}; max retries: ${config.maxRetries}; cooldown: ${config.cooldownMs / 1000}s`);
      if (config.exaKeys.length > 0) {
        console.log(`Exa upstream: ${config.exaUrl.origin}; keys: ${config.exaKeys.length}; max retries: ${config.exaMaxRetries}; cooldown: ${config.exaCooldownMs / 1000}s`);
      }
    });

    const shutdown = () => server.close(() => process.exit(0));
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
