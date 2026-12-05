function emptyStats() {
  return {
    attempts: 0,
    successes: 0,
    failures: 0,
    lastStatusCode: null,
    lastError: null,
    lastUsedAt: null,
    lastFailureAt: null,
  };
}

export class KeyPool {
  constructor(keys, cooldownMs, name = 'Browserless') {
    if (!Array.isArray(keys) || keys.length === 0) {
      throw new Error(`At least one ${name} key is required`);
    }

    this.name = name;
    this.keys = keys.map((value, index) => ({
      id: index,
      value,
      cooldownUntil: 0,
      stats: emptyStats(),
    }));
    this.cooldownMs = cooldownMs;
    this.cursor = 0;
  }

  pick(now = Date.now()) {
    for (let offset = 0; offset < this.keys.length; offset += 1) {
      const index = (this.cursor + offset) % this.keys.length;
      const key = this.keys[index];
      if (key.cooldownUntil <= now) {
        this.cursor = (index + 1) % this.keys.length;
        key.stats.attempts += 1;
        key.stats.lastUsedAt = now;
        return key;
      }
    }
    return null;
  }

  markFailure(key, now = Date.now(), details = {}) {
    key.cooldownUntil = now + this.cooldownMs;
    key.stats.failures += 1;
    key.stats.lastFailureAt = now;
    if (details.statusCode !== undefined) key.stats.lastStatusCode = details.statusCode;
    if (details.error !== undefined) {
      key.stats.lastError = details.error;
    } else if (details.statusCode !== undefined) {
      key.stats.lastError = `HTTP ${details.statusCode}`;
    }
  }

  markSuccess(key, now = Date.now(), details = {}) {
    key.cooldownUntil = 0;
    key.stats.successes += 1;
    if (details.statusCode !== undefined) key.stats.lastStatusCode = details.statusCode;
    if (details.error !== undefined) key.stats.lastError = details.error;
    else if (details.statusCode !== undefined) key.stats.lastError = null;
  }

  nextAvailableDelay(now = Date.now()) {
    const soonest = Math.min(...this.keys.map((key) => key.cooldownUntil));
    return Math.max(0, soonest - now);
  }

  status(now = Date.now()) {
    return this.keys.map((key) => ({
      id: key.id,
      coolingDown: key.cooldownUntil > now,
      cooldownRemainingMs: Math.max(0, key.cooldownUntil - now),
    }));
  }

  statusWithStats(now = Date.now()) {
    return this.keys.map((key) => ({
      id: key.id,
      coolingDown: key.cooldownUntil > now,
      cooldownRemainingMs: Math.max(0, key.cooldownUntil - now),
      stats: { ...key.stats },
    }));
  }
}
