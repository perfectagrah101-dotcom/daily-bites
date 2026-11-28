'use strict';

// Keeps orders, prices and product photos in Supabase so they survive
// restarts on hosts with a temporary disk (e.g. Render's free plan).
//
// Talks to Supabase's REST and Storage APIs with fetch, so no extra npm
// packages are needed. Everything is loaded into memory at startup and each
// change is written straight through to Supabase. Run supabase/schema.sql
// once in the Supabase SQL editor to create the tables and bucket.
//
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (server only, never sent
// to browsers).

const { sanitize: sanitizePrices } = require('./prices');

const BUCKET = 'product-photos';
const PAGE = 1000;
const MAX_CACHED_BYTES = 64 * 1024 * 1024;

function createClient({ url, key, fetchImpl = fetch }) {
  if (!url || !key) throw new Error('Supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  const base = url.replace(/\/+$/, '');
  const auth = { apikey: key, Authorization: `Bearer ${key}` };

  async function call(path, { method = 'GET', headers = {}, body, expect = 'json' } = {}) {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: { ...auth, ...headers },
      body,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const error = new Error(`Supabase ${method} ${path.split('?')[0]} failed: ${response.status} ${text.slice(0, 200)}`);
      error.status = response.status;
      throw error;
    }
    if (expect === 'json') return response.json();
    if (expect === 'buffer') return Buffer.from(await response.arrayBuffer());
    await response.arrayBuffer().catch(() => {});
    return null;
  }

  return {
    async selectAll(table, columns, order) {
      const rows = [];
      for (let from = 0; ; from += PAGE) {
        const page = await call(`/rest/v1/${table}?select=${columns}${order ? `&order=${order}` : ''}`, {
          headers: { 'Range-Unit': 'items', Range: `${from}-${from + PAGE - 1}` },
        });
        rows.push(...page);
        if (page.length < PAGE) return rows;
      }
    },
    upsert(table, rows) {
      return call(`/rest/v1/${table}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows),
        expect: 'none',
      });
    },
    async listObjects() {
      const names = [];
      for (let offset = 0; ; offset += PAGE) {
        const page = await call(`/storage/v1/object/list/${BUCKET}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prefix: '', limit: PAGE, offset }),
        });
        names.push(...page.map((entry) => entry.name).filter(Boolean));
        if (page.length < PAGE) return names;
      }
    },
    uploadObject(name, buffer, type) {
      return call(`/storage/v1/object/${BUCKET}/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'Content-Type': type, 'x-upsert': 'true', 'Cache-Control': '31536000' },
        body: buffer,
        expect: 'none',
      });
    },
    downloadObject(name) {
      return call(`/storage/v1/object/${BUCKET}/${encodeURIComponent(name)}`, { expect: 'buffer' });
    },
    removeObject(name) {
      return call(`/storage/v1/object/${BUCKET}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: [name] }),
        expect: 'none',
      });
    },
  };
}

// Same interface as createFileStore in store.js.
async function createSupabaseOrderStore(client) {
  const orders = new Map();
  const idem = new Map();
  for (const row of await client.selectAll('orders', 'data', 'created_at.asc')) {
    const order = row.data;
    if (!order || typeof order.number !== 'string') continue;
    orders.set(order.number, order);
    if (order.idempotencyKey) idem.set(order.idempotencyKey, order.number);
  }

  let queue = Promise.resolve();
  return {
    save(order) {
      const run = queue.then(async () => {
        await client.upsert('orders', [
          {
            number: order.number,
            idempotency_key: order.idempotencyKey || null,
            data: order,
            created_at: order.createdAt || new Date().toISOString(),
            updated_at: order.updatedAt || order.createdAt || new Date().toISOString(),
          },
        ]);
        orders.set(order.number, order);
        if (order.idempotencyKey) idem.set(order.idempotencyKey, order.number);
      });
      queue = run.catch(() => {});
      return run;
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

/** Loads everything and returns { store, priceStore, photoBackend }. */
async function createSupabaseBackends({ url, key, fetchImpl, logger = console }) {
  const client = createClient({ url, key, fetchImpl });

  const [store, settingsRows, objectNames] = await Promise.all([
    createSupabaseOrderStore(client),
    client.selectAll('settings', 'key,value'),
    client.listObjects(),
  ]);
  const settings = Object.fromEntries(settingsRows.map((row) => [row.key, row.value]));
  const saveSetting = (name, value) =>
    client.upsert('settings', [{ key: name, value, updated_at: new Date().toISOString() }]);

  // Prices: same interface as createFilePriceStore.
  let prices = sanitizePrices(settings.prices);
  let priceQueue = Promise.resolve();
  const priceStore = {
    get: () => prices,
    set(next) {
      const clean = sanitizePrices(next);
      const run = priceQueue.then(async () => {
        await saveSetting('prices', clean);
        prices = clean;
      });
      priceQueue = run.catch(() => {});
      return run;
    },
  };

  // Photos: uploads live in the storage bucket, with a small memory cache so
  // shoppers' requests don't all go to Supabase.
  const names = new Set(objectNames);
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
  const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

  const photoBackend = {
    initial: settings.photos || {},
    save: (overrides) => saveSetting('photos', overrides),
    uploads: {
      has: (name) => names.has(name),
      async write(name, buffer) {
        if (names.has(name)) return;
        await client.uploadObject(name, buffer, TYPES[name.split('.').pop()] || 'application/octet-stream');
        names.add(name);
        remember(name, buffer);
      },
      async read(name) {
        if (!names.has(name)) return null;
        if (cache.has(name)) return cache.get(name);
        try {
          const buffer = await client.downloadObject(name);
          remember(name, buffer);
          return buffer;
        } catch (error) {
          logger.error?.('[supabase] could not download photo', name, error.message);
          return null;
        }
      },
      async remove(name) {
        await client.removeObject(name);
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

  return { store, priceStore, photoBackend };
}

module.exports = { createSupabaseBackends, createClient, BUCKET };
