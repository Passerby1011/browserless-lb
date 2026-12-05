function positiveInt(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return parsed;
}

function parseKeys(rawValue) {
  return String(rawValue ?? '')
    .split(/[\s,\r\n]+/)
    .map((key) => key.trim())
    .filter(Boolean);
}

function parseHttpUrl(rawValue, name, fallback) {
  const value = rawValue ?? fallback;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid http(s) URL`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`${name} must use http or https`);
  }
  return parsed;
}

export function loadConfig(env = process.env) {
  const rawKeys = env.BROWSERLESS_KEYS ?? env.BROWSERLESS_API_KEYS ?? '';
  const keys = parseKeys(rawKeys);
  const exaKeys = parseKeys(env.EXA_KEYS);

  if (keys.length === 0 && exaKeys.length === 0) {
    throw new Error('Set BROWSERLESS_KEYS or EXA_KEYS to a comma- or newline-separated list of API keys');
  }

  const proxyAuthToken = env.PROXY_AUTH_TOKEN?.trim();
  if (!proxyAuthToken) {
    throw new Error('Set PROXY_AUTH_TOKEN to protect the proxy endpoint');
  }

  const browserlessUrl = parseHttpUrl(
    env.BROWSERLESS_URL,
    'BROWSERLESS_URL',
    'https://production-sfo.browserless.io',
  );
  const exaUrl = parseHttpUrl(env.EXA_URL, 'EXA_URL', 'https://api.exa.ai');

  const usageApiUrl = parseHttpUrl(
    env.USAGE_API_URL,
    'USAGE_API_URL',
    'https://api.browserless.io/v1/account/usage',
  );

  const maxRetries = positiveInt(env.MAX_RETRIES, 2, 'MAX_RETRIES');
  const cooldownSeconds = positiveInt(env.COOLDOWN_SECONDS, 30, 'COOLDOWN_SECONDS');
  const upstreamTimeoutSeconds = positiveInt(env.UPSTREAM_TIMEOUT_SECONDS, 120, 'UPSTREAM_TIMEOUT_SECONDS');
  const usageTimeoutSeconds = positiveInt(env.USAGE_TIMEOUT_SECONDS, 10, 'USAGE_TIMEOUT_SECONDS');

  return {
    port: positiveInt(env.PORT, 3000, 'PORT'),
    browserlessUrl,
    keys,
    proxyAuthToken,
    maxRetries,
    cooldownMs: cooldownSeconds * 1000,
    upstreamTimeoutMs: upstreamTimeoutSeconds * 1000,
    maxRequestBodyBytes: positiveInt(env.MAX_REQUEST_BODY_MB, 32, 'MAX_REQUEST_BODY_MB') * 1024 * 1024,
    usageApiUrl,
    usageTimeoutMs: usageTimeoutSeconds * 1000,
    usageCacheMs: positiveInt(env.USAGE_CACHE_SECONDS, 30, 'USAGE_CACHE_SECONDS') * 1000,
    exaKeys,
    exaUrl,
    exaMaxRetries: positiveInt(env.EXA_MAX_RETRIES, maxRetries, 'EXA_MAX_RETRIES'),
    exaCooldownMs: positiveInt(env.EXA_COOLDOWN_SECONDS, cooldownSeconds, 'EXA_COOLDOWN_SECONDS') * 1000,
    exaUpstreamTimeoutMs: positiveInt(
      env.EXA_UPSTREAM_TIMEOUT_SECONDS,
      upstreamTimeoutSeconds,
      'EXA_UPSTREAM_TIMEOUT_SECONDS',
    ) * 1000,
    exaDashboardCookie: String(env.EXA_DASHBOARD_COOKIE ?? '').trim(),
    exaServiceKey: String(env.EXA_SERVICE_KEY ?? '').trim(),
    exaBalanceTimeoutMs: positiveInt(
      env.EXA_BALANCE_TIMEOUT_SECONDS,
      usageTimeoutSeconds,
      'EXA_BALANCE_TIMEOUT_SECONDS',
    ) * 1000,
    exaBalanceCacheMs: positiveInt(env.EXA_BALANCE_CACHE_SECONDS, 60, 'EXA_BALANCE_CACHE_SECONDS') * 1000,
    // These URLs are fixed defaults. Tests build config objects directly to point
    // them at local stubs; there are deliberately no environment overrides.
    exaDashboardCreditsUrl: parseHttpUrl(
      undefined,
      'exaDashboardCreditsUrl',
      'https://dashboard.exa.ai/api/get-credits',
    ),
    exaTeamCreditsUrl: parseHttpUrl(
      undefined,
      'exaTeamCreditsUrl',
      'https://admin-api.exa.ai/team-management/credits',
    ),
  };
}
