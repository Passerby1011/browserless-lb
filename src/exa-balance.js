import { createHash } from 'node:crypto';

const DEFAULT_DASHBOARD_URL = 'https://dashboard.exa.ai/api/get-credits';
const DEFAULT_TEAM_URL = 'https://admin-api.exa.ai/team-management/credits';
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CACHE_MS = 60_000;
const FAILURE_CACHE_CAP_MS = 10_000;

// Caches the promise, not just the result, so concurrent page/API refreshes
// share one upstream request instead of stampeding the balance endpoint.
const cache = new Map();

function fingerprint(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
}

function cacheKeyFor({ dashboardUrl, teamUrl, cookie, serviceKey }) {
  const parts = [];
  if (cookie) parts.push(`dashboard|${String(dashboardUrl)}|${fingerprint(cookie)}`);
  if (serviceKey) parts.push(`team-management|${String(teamUrl)}|${fingerprint(serviceKey)}`);
  return parts.join('|');
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function firstFiniteNumber(object, names) {
  for (const name of names) {
    if (isFiniteNumber(object?.[name])) return object[name];
  }
  return null;
}

function firstString(object, names) {
  for (const name of names) {
    if (typeof object?.[name] === 'string' && object[name]) return object[name];
  }
  return null;
}

function normalizeExpiring(items, amountNames, expiresNames, centsNames = []) {
  if (!Array.isArray(items)) return [];
  const output = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    let amountUsd = firstFiniteNumber(item, amountNames);
    if (amountUsd === null) {
      const amountCents = firstFiniteNumber(item, centsNames);
      if (amountCents !== null) amountUsd = amountCents / 100;
    }
    const expiresAt = firstString(item, expiresNames);
    if (amountUsd === null || expiresAt === null) continue;
    output.push({ amountUsd, expiresAt });
  }
  return output;
}

async function requestJson(url, headers, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (response.status !== 200) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore body cancellation failures; the status is the useful signal.
      }
      return { error: `HTTP ${response.status}` };
    }

    let body;
    try {
      body = await response.text();
    } catch {
      return { error: controller.signal.aborted ? 'timeout' : 'network error' };
    }
    try {
      return { data: JSON.parse(body) };
    } catch {
      return { error: 'invalid JSON' };
    }
  } catch {
    // Do not include the thrown message: it can contain URL or request details.
    return { error: controller.signal.aborted ? 'timeout' : 'network error' };
  } finally {
    clearTimeout(timer);
  }
}

function emptyResult(configured, fetchedAt, error = null) {
  return {
    configured,
    ok: false,
    source: null,
    creditsUsd: null,
    expiringCredits: [],
    generatedAt: null,
    fetchedAt,
    error,
  };
}

async function resolveExaBalance(config, dashboardUrl, teamUrl, cookie, serviceKey, timeoutMs) {
  const fetchedAt = new Date().toISOString();
  if (!cookie && !serviceKey) return emptyResult(false, fetchedAt);

  const errors = [];

  if (cookie) {
    const response = await requestJson(
      dashboardUrl,
      { Cookie: cookie, Accept: 'application/json' },
      timeoutMs,
    );
    if (response.error) {
      errors.push(`dashboard: ${response.error}`);
    } else {
      const cents = response.data?.orbCreditsInCents;
      if (!isFiniteNumber(cents)) {
        errors.push('dashboard: invalid response');
      } else {
        const debt = isFiniteNumber(response.data.orbInvoiceDebt) ? response.data.orbInvoiceDebt : 0;
        return {
          configured: true,
          ok: true,
          source: 'dashboard',
          creditsUsd: (cents - debt) / 100,
          expiringCredits: normalizeExpiring(
            response.data.expiringCredits,
            ['amountUsd', 'amount_usd', 'amount'],
            ['expiresAt', 'expires_at'],
            ['balanceCents', 'balance_cents'],
          ),
          generatedAt: null,
          fetchedAt,
          error: null,
        };
      }
    }
  }

  if (serviceKey) {
    const response = await requestJson(
      teamUrl,
      { 'x-api-key': serviceKey, Accept: 'application/json' },
      timeoutMs,
    );
    if (response.error) {
      errors.push(`team-management: ${response.error}`);
    } else {
      const creditsUsd = response.data?.credits_usd;
      if (!isFiniteNumber(creditsUsd)) {
        errors.push('team-management: invalid response');
      } else {
        const generatedAt = typeof response.data.metadata?.generated_at === 'string'
          ? response.data.metadata.generated_at
          : null;
        return {
          configured: true,
          ok: true,
          source: 'team-management',
          creditsUsd,
          expiringCredits: normalizeExpiring(
            response.data.expiring_credits,
            ['amount_usd'],
            ['expires_at'],
          ),
          generatedAt,
          fetchedAt,
          error: null,
        };
      }
    }
  }

  return emptyResult(true, fetchedAt, errors.join('; '));
}

export async function fetchExaBalance(config = {}) {
  config = config ?? {};
  const cookie = String(config.exaDashboardCookie ?? '').trim();
  const serviceKey = String(config.exaServiceKey ?? '').trim();
  if (!cookie && !serviceKey) return emptyResult(false, new Date().toISOString());

  const dashboardUrl = config.exaDashboardCreditsUrl ?? DEFAULT_DASHBOARD_URL;
  const teamUrl = config.exaTeamCreditsUrl ?? DEFAULT_TEAM_URL;
  const timeoutMs = Number.isFinite(config.exaBalanceTimeoutMs)
    ? Math.max(0, config.exaBalanceTimeoutMs)
    : DEFAULT_TIMEOUT_MS;
  const cacheMs = Number.isFinite(config.exaBalanceCacheMs)
    ? Math.max(0, config.exaBalanceCacheMs)
    : DEFAULT_CACHE_MS;

  const key = cacheKeyFor({ dashboardUrl, teamUrl, cookie, serviceKey });
  const now = Date.now();
  const cached = cache.get(key);
  if (cacheMs > 0 && cached && (!cached.settled || now < cached.expiresAt)) return cached.promise;

  const promise = resolveExaBalance(config, dashboardUrl, teamUrl, cookie, serviceKey, timeoutMs)
    .catch(() => emptyResult(true, new Date().toISOString(), 'internal error'));

  if (cacheMs > 0) {
    const entry = { promise, expiresAt: now + cacheMs, settled: false };
    cache.set(key, entry);
    promise.then((result) => {
      const ttl = result.ok ? cacheMs : Math.min(cacheMs, FAILURE_CACHE_CAP_MS);
      entry.settled = true;
      entry.expiresAt = Date.now() + ttl;
    });
  }

  return promise;
}
