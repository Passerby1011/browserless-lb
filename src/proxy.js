import http from 'node:http';
import https from 'node:https';

const BROWSERLESS_RETRYABLE_STATUS_CODES = new Set([408, 425, 429, 500, 502, 503, 504]);
const EXA_RETRYABLE_STATUS_CODES = new Set([401, 402, 403, 408, 425, 429, 500, 502, 503, 504]);
// Kept as the default export name for backwards compatibility.
const RETRYABLE_STATUS_CODES = BROWSERLESS_RETRYABLE_STATUS_CODES;
const EXA_PREFIX = '/exa';
const BROWSERLESS_PREFIX = '/browserless';

function clientFor(url) {
  return url.protocol === 'https:' ? https : http;
}

export function resolveRoute(requestUrl) {
  const incoming = new URL(requestUrl || '/', 'http://browserless-lb.local');
  const pathname = incoming.pathname;

  if (pathname === EXA_PREFIX || pathname === `${EXA_PREFIX}/`) {
    return {
      service: 'exa',
      pathname: null,
      search: incoming.search,
      invalid: true,
      message: 'Use /exa/search, /exa/contents, /exa/answer, or another Exa endpoint',
    };
  }

  if (pathname.startsWith(`${EXA_PREFIX}/`)) {
    return {
      service: 'exa',
      pathname: pathname.slice(EXA_PREFIX.length),
      search: incoming.search,
      invalid: false,
    };
  }

  if (pathname === BROWSERLESS_PREFIX || pathname === `${BROWSERLESS_PREFIX}/`) {
    return {
      service: 'browserless',
      pathname: null,
      search: incoming.search,
      invalid: true,
      message: 'Use /browserless/scrape, /browserless/content, or another Browserless endpoint',
    };
  }

  if (pathname.startsWith(`${BROWSERLESS_PREFIX}/`)) {
    return {
      service: 'browserless',
      pathname: pathname.slice(BROWSERLESS_PREFIX.length),
      search: incoming.search,
      invalid: false,
    };
  }

  return {
    service: 'browserless',
    pathname,
    search: incoming.search,
    invalid: false,
  };
}

function joinedPath(baseUrl, pathname) {
  const basePath = baseUrl.pathname.replace(/\/$/, '');
  return `${basePath}${pathname}` || '/';
}

export function targetUrl(baseUrl, requestUrl, key) {
  const incoming = new URL(requestUrl, 'http://browserless-lb.local');
  const target = new URL(baseUrl.toString());
  target.pathname = joinedPath(target, incoming.pathname);
  target.search = incoming.search;
  target.searchParams.delete('token');
  target.searchParams.set('token', key);
  return target;
}

export function exaTargetUrl(baseUrl, route) {
  const target = new URL(baseUrl.toString());
  target.pathname = joinedPath(target, route.pathname);
  target.search = route.search;
  target.searchParams.delete('token');
  return target;
}

export function isRetryableStatus(statusCode) {
  return RETRYABLE_STATUS_CODES.has(statusCode);
}

export function isExaRetryableStatus(statusCode) {
  return EXA_RETRYABLE_STATUS_CODES.has(statusCode);
}

export function readBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Request body is too large'), { statusCode: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function stripHeader(headers, name) {
  const target = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) delete headers[key];
  }
}

function requestOptions(target, request, key, body, service) {
  const headers = { ...request.headers };
  stripHeader(headers, 'host');
  stripHeader(headers, 'connection');
  stripHeader(headers, 'transfer-encoding');
  if (service === 'exa') {
    stripHeader(headers, 'authorization');
    stripHeader(headers, 'x-api-key');
  }
  if (body !== undefined) headers['content-length'] = body.length;
  if (service === 'exa') headers['x-api-key'] = key;
  return {
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || undefined,
    method: request.method,
    path: `${target.pathname}${target.search}`,
    headers: {
      ...headers,
      host: target.host,
      'x-forwarded-for': request.socket?.remoteAddress ?? '',
    },
    agent: false,
  };
}

function responseHeaders(headers) {
  const output = { ...headers };
  delete output.connection;
  delete output['transfer-encoding'];
  return output;
}

function collectResponse(response) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => resolve(Buffer.concat(chunks)));
    response.on('error', reject);
  });
}

function sendBufferedResponse(response, body, clientResponse) {
  const headers = responseHeaders(response.headers);
  headers['content-length'] = body.length;
  clientResponse.writeHead(response.statusCode, response.statusMessage, headers);
  clientResponse.end(body);
}

function sendJson(response, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
  });
  response.end(body);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function serviceDetails(service, config) {
  if (service === 'exa') {
    return {
      label: 'Exa',
      baseUrl: config.exaUrl ?? new URL('https://api.exa.ai'),
      maxRetries: config.exaMaxRetries ?? config.maxRetries ?? 0,
      upstreamTimeoutMs: config.exaUpstreamTimeoutMs ?? config.upstreamTimeoutMs ?? 120_000,
      retryable: isExaRetryableStatus,
    };
  }
  return {
    label: 'Browserless',
    baseUrl: config.browserlessUrl,
    maxRetries: config.maxRetries ?? 0,
    upstreamTimeoutMs: config.upstreamTimeoutMs ?? 120_000,
    retryable: isRetryableStatus,
  };
}

export async function forwardHttp({ request, response, body, pool, config, logger = console, route }) {
  const resolved = route ?? resolveRoute(request.url);
  const details = serviceDetails(resolved.service, config);

  if (resolved.invalid) {
    sendJson(response, 404, { error: resolved.message });
    return;
  }
  if (!pool) {
    sendJson(response, 503, { error: `${details.label} is not configured` });
    return;
  }

  let lastFailure = null;
  for (let attempt = 0; attempt <= details.maxRetries; attempt += 1) {
    let key = pool.pick();
    if (!key) {
      const delay = pool.nextAvailableDelay();
      if (delay > 0) await wait(delay);
      key = pool.pick();
    }
    if (!key) {
      sendJson(response, 503, { error: `No ${details.label} key is available` });
      return;
    }

    try {
      const result = await forwardHttpOnce({
        request,
        response,
        body,
        key,
        config,
        route: resolved,
        details,
      });
      if (result.retryable) {
        pool.markFailure(key, Date.now(), {
          statusCode: result.statusCode,
          error: `HTTP ${result.statusCode}`,
        });
        lastFailure = result;
        logger.warn?.(`${details.label} key ${key.id} returned ${result.statusCode}; cooling down`);
        if (attempt < details.maxRetries) continue;
        sendBufferedResponse(result.upstreamResponse, result.body, response);
        return;
      }
      pool.markSuccess(key, Date.now(), { statusCode: result.statusCode });
      return;
    } catch (error) {
      pool.markFailure(key, Date.now(), { error: error.message });
      lastFailure = error;
      logger.warn?.(`${details.label} key ${key.id} failed: ${error.message}; cooling down`);
      if (attempt >= details.maxRetries) break;
    }
  }

  sendJson(response, 502, {
    error: `${details.label} request failed after retries`,
    detail: lastFailure?.message ?? 'unknown upstream error',
  });
}

function forwardHttpOnce({ request, response, body, key, config, route, details }) {
  const target = route.service === 'exa'
    ? exaTargetUrl(details.baseUrl, route)
    : targetUrl(details.baseUrl, `${route.pathname}${route.search}`, key.value);
  const client = clientFor(target);
  return new Promise((resolve, reject) => {
    const upstreamRequest = client.request(
      requestOptions(target, request, key.value, body, route.service),
      async (upstreamResponse) => {
        if (details.retryable(upstreamResponse.statusCode)) {
          try {
            const responseBody = await collectResponse(upstreamResponse);
            resolve({
              retryable: true,
              statusCode: upstreamResponse.statusCode,
              upstreamResponse,
              body: responseBody,
            });
          } catch (error) {
            reject(error);
          }
          return;
        }

        response.writeHead(
          upstreamResponse.statusCode,
          upstreamResponse.statusMessage,
          responseHeaders(upstreamResponse.headers),
        );
        upstreamResponse.pipe(response);
        upstreamResponse.on('error', () => resolve({ retryable: false, statusCode: upstreamResponse.statusCode }));
        upstreamResponse.on('end', () => resolve({ retryable: false, statusCode: upstreamResponse.statusCode }));
      },
    );

    upstreamRequest.setTimeout(details.upstreamTimeoutMs, () => {
      upstreamRequest.destroy(new Error('Upstream request timed out'));
    });
    upstreamRequest.on('error', reject);
    if (body.length > 0) upstreamRequest.write(body);
    upstreamRequest.end();
  });
}

function rawStatusLine(response) {
  return `HTTP/1.1 ${response.statusCode} ${response.statusMessage || ''}\r\n`;
}

function writeRawResponse(socket, response, body) {
  const headers = responseHeaders(response.headers);
  headers['content-length'] = body.length;
  let raw = rawStatusLine(response);
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const item of value) raw += `${name}: ${item}\r\n`;
    } else if (value !== undefined) {
      raw += `${name}: ${value}\r\n`;
    }
  }
  socket.write(`${raw}\r\n`);
  socket.write(body);
  socket.end();
}

export async function forwardWebSocket({ request, socket, head, pool, config, logger = console, route }) {
  const resolved = route ?? resolveRoute(request.url);
  if (resolved.service === 'exa') {
    socket.end('HTTP/1.1 501 Not Implemented\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return;
  }
  if (resolved.invalid) {
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return;
  }
  if (!pool) {
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return;
  }

  let lastFailure = null;
  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    let key = pool.pick();
    if (!key) {
      const delay = pool.nextAvailableDelay();
      if (delay > 0) await wait(delay);
      key = pool.pick();
    }
    if (!key) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }

    try {
      const result = await forwardWebSocketOnce({ request, socket, head, key, config, route: resolved });
      if (result.retryable) {
        pool.markFailure(key, Date.now(), {
          statusCode: result.statusCode,
          error: `HTTP ${result.statusCode}`,
        });
        lastFailure = result;
        logger.warn?.(`Browserless key ${key.id} returned ${result.statusCode}; cooling down`);
        if (attempt < config.maxRetries) continue;
        writeRawResponse(socket, result.upstreamResponse, result.body);
        return;
      }
      pool.markSuccess(key, Date.now(), { statusCode: result.statusCode });
      return;
    } catch (error) {
      pool.markFailure(key, Date.now(), { error: error.message });
      lastFailure = error;
      logger.warn?.(`Browserless key ${key.id} failed: ${error.message}; cooling down`);
      if (attempt >= config.maxRetries) break;
    }
  }

  socket.end(`HTTP/1.1 502 Bad Gateway\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n${JSON.stringify({ error: 'Browserless WebSocket failed after retries', detail: lastFailure?.message ?? 'unknown upstream error' })}`);
}

function forwardWebSocketOnce({ request, socket, head, key, config, route }) {
  const target = targetUrl(config.browserlessUrl, `${route.pathname}${route.search}`, key.value);
  const client = clientFor(target);
  return new Promise((resolve, reject) => {
    const headers = requestOptions(target, request, key.value, undefined, 'browserless').headers;
    headers.connection = 'Upgrade';
    headers.upgrade = 'websocket';
    const upstreamRequest = client.request(
      { ...requestOptions(target, request, key.value, undefined, 'browserless'), headers },
    );
    upstreamRequest.on('upgrade', (upstreamResponse, upstreamSocket, upstreamHead) => {
      let raw = rawStatusLine(upstreamResponse);
      for (const [name, value] of Object.entries(upstreamResponse.headers)) {
        if (Array.isArray(value)) {
          for (const item of value) raw += `${name}: ${item}\r\n`;
        } else if (value !== undefined) {
          raw += `${name}: ${value}\r\n`;
        }
      }
      socket.write(`${raw}\r\n`);
      if (upstreamHead?.length) socket.write(upstreamHead);
      if (head?.length) upstreamSocket.write(head);
      socket.pipe(upstreamSocket);
      upstreamSocket.pipe(socket);
      resolve({ retryable: false, statusCode: upstreamResponse.statusCode });
    });
    upstreamRequest.on('response', async (upstreamResponse) => {
      try {
        const responseBody = await collectResponse(upstreamResponse);
        resolve({
          retryable: isRetryableStatus(upstreamResponse.statusCode),
          statusCode: upstreamResponse.statusCode,
          upstreamResponse,
          body: responseBody,
        });
      } catch (error) {
        reject(error);
      }
    });
    upstreamRequest.setTimeout(config.upstreamTimeoutMs, () => {
      upstreamRequest.destroy(new Error('Upstream WebSocket timed out'));
    });
    upstreamRequest.on('error', reject);
    upstreamRequest.end();
  });
}

export { RETRYABLE_STATUS_CODES, BROWSERLESS_RETRYABLE_STATUS_CODES, EXA_RETRYABLE_STATUS_CODES };
