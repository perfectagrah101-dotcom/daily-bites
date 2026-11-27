'use strict';

function createRateLimiter({ now = () => Date.now() } = {}) {
  const buckets = new Map();

  function hit(key, max, windowMs) {
    const timestamp = now();
    const bucket = buckets.get(key);
    if (!bucket || timestamp >= bucket.reset) {
      buckets.set(key, { count: 1, reset: timestamp + windowMs });
      return { allowed: true, remaining: max - 1, retryAfter: 0 };
    }
    if (bucket.count >= max) {
      return {
        allowed: false,
        remaining: 0,
        retryAfter: Math.max(1, Math.ceil((bucket.reset - timestamp) / 1000)),
      };
    }
    bucket.count += 1;
    return { allowed: true, remaining: max - bucket.count, retryAfter: 0 };
  }

  const timer = setInterval(() => {
    const timestamp = now();
    for (const [key, bucket] of buckets) {
      if (timestamp >= bucket.reset) buckets.delete(key);
    }
  }, 60_000);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    hit,
    reset() {
      buckets.clear();
    },
    stop() {
      clearInterval(timer);
    },
  };
}

module.exports = { createRateLimiter };
