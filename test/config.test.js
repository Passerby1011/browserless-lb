import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

const PROXY_TOKEN = 'config_test_proxy_token';

test('starts with only Exa keys configured', () => {
  const config = loadConfig({
    EXA_KEYS: 'exa_key_a, exa_key_b',
    PROXY_AUTH_TOKEN: PROXY_TOKEN,
  });

  assert.deepEqual(config.keys, []);
  assert.deepEqual(config.exaKeys, ['exa_key_a', 'exa_key_b']);
  assert.equal(config.exaUrl.toString(), 'https://api.exa.ai/');
  assert.equal(config.exaMaxRetries, 2);
  assert.equal(config.exaCooldownMs, 30_000);
  assert.equal(config.exaUpstreamTimeoutMs, 120_000);
});

test('parses Exa settings and falls back to Browserless defaults', () => {
  const config = loadConfig({
    BROWSERLESS_KEYS: 'browserless_a, browserless_b',
    EXA_KEYS: 'exa_a\nexa_b',
    EXA_URL: 'http://127.0.0.1:8123',
    PROXY_AUTH_TOKEN: PROXY_TOKEN,
    MAX_RETRIES: '3',
    COOLDOWN_SECONDS: '7',
    UPSTREAM_TIMEOUT_SECONDS: '50',
  });

  assert.deepEqual(config.keys, ['browserless_a', 'browserless_b']);
  assert.deepEqual(config.exaKeys, ['exa_a', 'exa_b']);
  assert.equal(config.exaUrl.origin, 'http://127.0.0.1:8123');
  assert.equal(config.exaMaxRetries, 3);
  assert.equal(config.exaCooldownMs, 7_000);
  assert.equal(config.exaUpstreamTimeoutMs, 50_000);
});

test('uses explicit Exa overrides when provided', () => {
  const config = loadConfig({
    EXA_KEYS: 'exa_a',
    EXA_URL: 'http://127.0.0.1:8124',
    PROXY_AUTH_TOKEN: PROXY_TOKEN,
    EXA_MAX_RETRIES: '4',
    EXA_COOLDOWN_SECONDS: '9',
    EXA_UPSTREAM_TIMEOUT_SECONDS: '20',
  });

  assert.equal(config.exaMaxRetries, 4);
  assert.equal(config.exaCooldownMs, 9_000);
  assert.equal(config.exaUpstreamTimeoutMs, 20_000);
});

test('requires at least one key source and mentions both env vars', () => {
  assert.throws(
    () => loadConfig({ PROXY_AUTH_TOKEN: PROXY_TOKEN }),
    (error) => error.message.includes('BROWSERLESS_KEYS')
      && error.message.includes('EXA_KEYS'),
  );
});

test('still requires the proxy auth token when only Exa is configured', () => {
  assert.throws(
    () => loadConfig({ EXA_KEYS: 'exa_a' }),
    /PROXY_AUTH_TOKEN/,
  );
});

test('rejects a non-http Exa URL', () => {
  assert.throws(
    () => loadConfig({
      EXA_KEYS: 'exa_a',
      EXA_URL: 'ftp://api.exa.ai',
      PROXY_AUTH_TOKEN: PROXY_TOKEN,
    }),
    /EXA_URL must use http or https/,
  );
  assert.throws(
    () => loadConfig({
      EXA_KEYS: 'exa_a',
      EXA_URL: 'not a url',
      PROXY_AUTH_TOKEN: PROXY_TOKEN,
    }),
    /EXA_URL must be a valid http\(s\) URL/,
  );
});
