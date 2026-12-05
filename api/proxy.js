import { loadConfig } from '../src/config.js';
import { KeyPool } from '../src/scheduler.js';
import { forwardHttp, readBody, resolveRoute } from '../src/proxy.js';
import { isAuthorized, sendUnauthorized } from '../src/auth.js';
import { fetchUsageForKeys, maskKey } from '../src/usage.js';
import { renderUsagePage } from '../src/ui.js';

// Vercel reads this static config from the entrypoint. Browserless REST calls
// (content/scrape/screenshot/...) can run for tens of seconds, so the default
// function duration is not enough. Keep this in sync with the README.
export const config = { maxDuration: 60 };

let runtime;

function getRuntime() {
  if (!runtime) {
    const config = loadConfig();
    runtime = {
      config,
      browserlessPool: config.keys.length > 0
        ? new KeyPool(config.keys, config.cooldownMs)
        : null,
      exaPool: config.exaKeys.length > 0
        ? new KeyPool(config.exaKeys, config.exaCooldownMs, 'Exa')
        : null,
    };
  }
  return runtime;
}

function pathFromRequest(request) {
  const incoming = new URL(request.url || '/', 'http://vercel.local');
  const parameter = request.query?.__proxy_path ?? incoming.searchParams.get('__proxy_path');
  const rawPath = Array.isArray(parameter) ? parameter.join('/') : parameter;
  const pathname = rawPath ? `/${String(rawPath).replace(/^\/+/, '')}` : '/';
  return pathname === '/api' || pathname.startsWith('/api/')
    ? pathname.slice(4) || '/'
    : pathname;
}

export function browserlessRequestUrl(request) {
  const incoming = new URL(request.url || '/', 'http://vercel.local');
  const pathname = pathFromRequest(request);
  incoming.searchParams.delete('__proxy_path');
  return `${pathname}${incoming.search}`;
}

function sendJson(response, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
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
  const results = await fetchUsageForKeys(browserlessPool ? browserlessPool.keys : [], {
    url: config.usageApiUrl,
    timeoutMs: config.usageTimeoutMs,
    cacheMs: config.usageCacheMs,
  });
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

async function requestBody(request, maxBytes) {
  if (request.body !== undefined && request.body !== null) {
    if (Buffer.isBuffer(request.body)) return request.body;
    if (typeof request.body === 'string') return Buffer.from(request.body);
    return Buffer.from(JSON.stringify(request.body));
  }

  const contentLength = Number(request.headers?.['content-length'] ?? 0);
  if (contentLength === 0 && !request.headers?.['transfer-encoding']) return Buffer.alloc(0);
  return readBody(request, maxBytes);
}

export default async function handler(request, response) {
  try {
    const active = getRuntime();
    if (!isAuthorized(request.url, active.config.proxyAuthToken)) {
      sendUnauthorized(response);
      return;
    }

    const path = browserlessRequestUrl(request).split('?')[0];
    if (path === '/healthz' && request.method === 'GET') {
      const payload = { ok: true, keys: active.browserlessPool ? active.browserlessPool.status() : [] };
      if (active.exaPool) payload.exa = { configured: true, keys: active.exaPool.status() };
      sendJson(response, 200, payload);
      return;
    }

    if ((path === '/ui' || path === '/') && request.method === 'GET') {
      sendHtml(response, renderUsagePage({ exaConfigured: Boolean(active.exaPool) }));
      return;
    }

    if (path === '/usage' && request.method === 'GET') {
      sendJson(response, 200, await usagePayload(active.browserlessPool, active.exaPool, active.config));
      return;
    }

    const proxyRequest = Object.create(request);
    proxyRequest.url = browserlessRequestUrl(request);
    const route = resolveRoute(proxyRequest.url);
    const pool = route.service === 'exa' ? active.exaPool : active.browserlessPool;
    const body = await requestBody(request, active.config.maxRequestBodyBytes);
    await forwardHttp({
      request: proxyRequest,
      response,
      body,
      pool,
      config: active.config,
      logger: console,
      route,
    });
  } catch (error) {
    if (!response.headersSent) sendJson(response, error.statusCode ?? 500, { error: error.message });
    else response.destroy(error);
  }
}
