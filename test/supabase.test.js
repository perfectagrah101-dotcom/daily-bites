'use strict';

// Runs the Supabase storage against a small in-memory imitation of the
// Supabase REST + Storage APIs, so it can be tested without an account.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createApp } = require('../lib/app');
const { createPhotoService } = require('../lib/photos');
const { createSupabaseBackends, BUCKET } = require('../lib/supabase');

const KEY = 'service-role-test-key';
const PASSWORD = 'correct horse battery staple';

function fakeSupabase() {
  const tables = { orders: new Map(), settings: new Map() };
  const objects = new Map();
  const calls = [];
  const primary = { orders: 'number', settings: 'key' };

  async function fetchImpl(url, { method = 'GET', headers = {}, body } = {}) {
    const { pathname } = new URL(url);
    calls.push(`${method} ${pathname}`);
    if (headers.apikey !== KEY || headers.Authorization !== `Bearer ${KEY}`) {
      return new Response('{"message":"Invalid API key"}', { status: 401 });
    }
    const rest = /^\/rest\/v1\/(\w+)$/.exec(pathname);
    if (rest) {
      const table = tables[rest[1]];
      if (!table) return new Response('{"message":"relation does not exist"}', { status: 404 });
      if (method === 'GET') {
        const [from, to] = (headers.Range || '0-999').split('-').map(Number);
        return Response.json([...table.values()].slice(from, to + 1));
      }
      if (method === 'POST') {
        assert.match(headers.Prefer, /resolution=merge-duplicates/);
        for (const row of JSON.parse(body)) table.set(row[primary[rest[1]]], structuredClone(row));
        return new Response(null, { status: 201 });
      }
    }
    if (pathname === `/storage/v1/object/list/${BUCKET}` && method === 'POST') {
      return Response.json([...objects.keys()].map((name) => ({ name })));
    }
    const object = new RegExp(`^/storage/v1/object/${BUCKET}/(.+)$`).exec(pathname);
    if (object && method === 'POST') {
      objects.set(decodeURIComponent(object[1]), Buffer.from(body));
      return Response.json({ Key: object[1] });
    }
    if (object && method === 'GET') {
      const data = objects.get(decodeURIComponent(object[1]));
      return data ? new Response(data) : new Response('{"message":"not found"}', { status: 404 });
    }
    if (pathname === `/storage/v1/object/${BUCKET}` && method === 'DELETE') {
      for (const name of JSON.parse(body).prefixes) objects.delete(name);
      return Response.json([]);
    }
    return new Response('{"message":"unexpected"}', { status: 400 });
  }

  return { fetchImpl, tables, objects, calls };
}

async function boot(fake) {
  const { store, priceStore, photoBackend } = await createSupabaseBackends({
    url: 'https://example.supabase.co/',
    key: KEY,
    fetchImpl: fake.fetchImpl,
  });
  const app = createApp({
    store,
    priceStore,
    photos: createPhotoService({ backend: photoBackend }),
    secret: 'supabase-test-secret',
    adminPassword: PASSWORD,
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  return { server, base, cookie, store };
}

const close = (server) => new Promise((resolve) => server.close(resolve));

test('orders, prices and photos are saved in Supabase and come back after a restart', async (t) => {
  const fake = fakeSupabase();
  const first = await boot(fake);

  // A customer order.
  const placed = await fetch(`${first.base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: [{ kind: 'product', productId: 'meat-pie', variantId: 'single', quantity: 2 }],
      customer: { firstName: 'Ama', lastName: 'Mensah', email: 'ama@example.com', phone: '0241234567' },
      delivery: { zoneId: 'pickup', address: 'Pick up', city: 'Tema' },
      payment: { method: 'delivery' },
      acceptTerms: true,
      idempotencyKey: 'supabase-test-001',
    }),
  });
  assert.equal(placed.status, 201);
  const number = (await placed.json()).order.number;
  assert.equal(fake.tables.orders.get(number).data.status, 'confirmed');

  // The owner marks it paid.
  const patched = await fetch(`${first.base}/api/admin/orders/${number}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: first.cookie },
    body: JSON.stringify({ paymentStatus: 'paid' }),
  });
  assert.equal(patched.status, 200);

  // A price change and an extra photo.
  const priced = await fetch(`${first.base}/api/admin/prices`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: first.cookie },
    body: JSON.stringify({ changes: [{ kind: 'product', productId: 'combo-1', variantId: 'combo', price: 2800 }] }),
  });
  assert.equal(priced.status, 200);
  const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a real enough jpeg')]);
  const uploaded = await fetch(`${first.base}/api/admin/photos/meat-pie?action=add`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg', Cookie: first.cookie },
    body: photo,
  });
  assert.equal(uploaded.status, 200);
  assert.equal(fake.objects.size, 1);
  await close(first.server);

  // "Restart": a brand-new server loads everything back from Supabase.
  const second = await boot(fake);
  t.after(() => close(second.server));

  assert.equal(second.store.get(number).paymentStatus, 'paid');
  const catalog = await (await fetch(`${second.base}/api/catalog`)).json();
  assert.equal(catalog.products.find((p) => p.id === 'combo-1').variants[0].price, 2800);
  const pie = catalog.products.find((p) => p.id === 'meat-pie');
  assert.equal(pie.photos.length, 2);

  const served = await fetch(`${second.base}${pie.photos[1]}`);
  assert.equal(served.status, 200);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), photo);

  // Removing the photo deletes it from Supabase Storage too.
  const removed = await fetch(`${second.base}/api/admin/photos/meat-pie`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: second.cookie },
    body: JSON.stringify({ action: 'remove', index: 1 }),
  });
  assert.equal(removed.status, 200);
  assert.equal(fake.objects.size, 0);
});

test('a wrong key stops the shop from starting instead of silently losing data', async () => {
  const fake = fakeSupabase();
  await assert.rejects(
    createSupabaseBackends({ url: 'https://example.supabase.co', key: 'wrong', fetchImpl: fake.fetchImpl }),
    /401/
  );
});
