'use strict';

// Keeps orders, prices and product photos in Postgres (Neon) so they
// survive restarts on hosts with a temporary disk, such as Render's free plan.
//
// The shop is a long-running Node server, so it uses node-postgres (`pg`)
// with one small pool on Neon's pooled DATABASE_URL. Everything is loaded
// into memory at startup and each change is written straight through, so
// the rest of the app keeps its simple synchronous reads.

const { Pool } = require('pg');
const { sanitize: sanitizePrices } = require('./prices');

// Neon URLs say sslmode=require. Spell out verify-full (full certificate
// check, which is what pg does today) so a future pg major version cannot
// quietly weaken it.
function strictSsl(connectionString) {
  try {
    const url = new URL(connectionString);
    const mode = url.searchParams.get('sslmode');
    if (!mode || ['prefer', 'require', 'verify-ca'].includes(mode)) url.searchParams.set('sslmode', 'verify-full');
    return url.toString();
  } catch {
    return connectionString;
  }
}

const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const MAX_CACHED_BYTES = 64 * 1024 * 1024;

// Runs async tasks one after another (keeps writes in order).
function serialQueue() {
  let queue = Promise.resolve();
  return (task) => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };
}

/** Same interface as createFileStore in store.js. */
async function createPostgresOrderStore(pool) {
  const orders = new Map();
  const idem = new Map();
  const { rows } = await pool.query('SELECT data FROM orders ORDER BY created_at, number');
  for (const { data: order } of rows) {
    if (!order || typeof order.number !== 'string') continue;
    orders.set(order.number, order);
    if (order.idempotencyKey) idem.set(order.idempotencyKey, order.number);
  }

  const serial = serialQueue();
  return {
    save(order) {
      return serial(async () => {
        const created = order.createdAt || new Date().toISOString();
        await pool.query(
          `INSERT INTO orders (number, idempotency_key, data, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (number) DO UPDATE
             SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [order.number, order.idempotencyKey || null, order, created, order.updatedAt || created]
        );
        orders.set(order.number, order);
        if (order.idempotencyKey) idem.set(order.idempotencyKey, order.number);
      });
    },
    get: (number) => orders.get(number) || null,
    findByIdempotency(key) {
      const number = idem.get(key);
      return number ? orders.get(number) || null : null;
    },
    all: () => [...orders.values()],
    get size() {
      return orders.size;
    },
  };
}

/**
 * Connects, loads everything and returns
 * { store, priceStore, photoBackend, close }.
 */
async function createPostgresBackends({ connectionString, pool: givenPool, logger = console }) {
  const pool = givenPool || new Pool({ connectionString: strictSsl(connectionString), max: 5, idleTimeoutMillis: 30_000 });
  pool.on('error', (error) => logger.error?.('[postgres] idle client error', error.message));

  const [store, settingsResult, photoResult] = await Promise.all([
    createPostgresOrderStore(pool),
    pool.query('SELECT key, value FROM settings'),
    pool.query('SELECT name FROM photo_files'),
  ]);
  const settings = Object.fromEntries(settingsResult.rows.map((row) => [row.key, row.value]));
  const saveSetting = (key, value) =>
    pool.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(value)]
    );

  // Prices: same interface as createFilePriceStore.
  let prices = sanitizePrices(settings.prices);
  const priceSerial = serialQueue();
  const priceStore = {
    get: () => prices,
    set(next) {
      const clean = sanitizePrices(next);
      return priceSerial(async () => {
        await saveSetting('prices', clean);
        prices = clean;
      });
    },
  };

  // Photos: bytes in photo_files, with a memory cache so shoppers' image
  // requests rarely reach the database (keeps egress and wake-ups down).
  const names = new Set(photoResult.rows.map((row) => row.name));
  const cache = new Map();
  let cachedBytes = 0;
  const remember = (name, buffer) => {
    if (cache.has(name) || buffer.length > MAX_CACHED_BYTES / 4) return;
    while (cachedBytes + buffer.length > MAX_CACHED_BYTES && cache.size) {
      const [oldest, value] = cache.entries().next().value;
      cache.delete(oldest);
      cachedBytes -= value.length;
    }
    cache.set(name, buffer);
    cachedBytes += buffer.length;
  };

  const photoBackend = {
    initial: settings.photos || {},
    save: (overrides) => saveSetting('photos', overrides),
    uploads: {
      has: (name) => names.has(name),
      async write(name, buffer) {
        if (names.has(name)) return;
        await pool.query(
          `INSERT INTO photo_files (name, content_type, data) VALUES ($1, $2, $3)
           ON CONFLICT (name) DO NOTHING`,
          [name, TYPES[name.split('.').pop()] || 'application/octet-stream', buffer]
        );
        names.add(name);
        remember(name, buffer);
      },
      async read(name) {
        if (!names.has(name)) return null;
        if (cache.has(name)) return cache.get(name);
        const { rows } = await pool.query('SELECT data FROM photo_files WHERE name = $1', [name]);
        if (!rows.length) return null;
        remember(name, rows[0].data);
        return rows[0].data;
      },
      async remove(name) {
        await pool.query('DELETE FROM photo_files WHERE name = $1', [name]);
        names.delete(name);
        const cached = cache.get(name);
        if (cached) {
          cache.delete(name);
          cachedBytes -= cached.length;
        }
      },
      list: () => [...names],
    },
  };

  return { store, priceStore, photoBackend, close: () => pool.end() };
}

module.exports = { createPostgresBackends, strictSsl };
